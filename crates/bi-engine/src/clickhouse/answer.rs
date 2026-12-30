//! The answer to one query, read line by line as it comes. An error may stand
//! among the rows: by the time the server meets one it has said "200 OK".

use std::borrow::Cow;
use std::ops::Range;

use reqwest::Response;

use crate::EngineError;

/// The header with the number of an error that comes before any row.
const NUMBER_HEADER: &str = "x-clickhouse-exception-code";

/// How the text of a later one begins, on a line of its own. Up to two lines
/// stand between it and the rows: a mark, and a word that belongs to the query.
const ERROR: &[u8] = b"Code: ";
const ERROR_LINES: usize = 3;

/// The error numbers that mean more than a query the server cannot run.
const UNKNOWN_DATABASE: u32 = 81;
const TIMEOUT_EXCEEDED: u32 = 159;
pub(super) const READONLY: u32 = 164;
const TOO_MANY_QUERIES: u32 = 202;
const SETTING_NOT_ALLOWED: u32 = 452;
const AUTHENTICATION_FAILED: u32 = 516;

pub(crate) struct Answer {
    pub(crate) names: Vec<String>,
    /// The type of each column, as ClickHouse writes it.
    pub(crate) types: Vec<String>,
    lines: Lines,
    /// An empty line stands after the last row.
    is_over: bool,
}

/// One row of an answer, or the last that is read of it.
pub(crate) enum Row<'l> {
    /// A JSON array.
    Whole(Cow<'l, str>),
    /// Longer than what may be held of one row.
    TooLong,
}

impl Answer {
    /// `max_line` is the most that is held of one row, besides what arrived
    /// together with its end.
    pub(super) async fn open(response: Response, max_line: usize) -> Result<Self, EngineError> {
        if let Some(number) = error_number(&response) {
            return Err(refused(number));
        }
        if !response.status().is_success() {
            let status = response.status().as_u16();
            tracing::warn!(status, "project database did not answer as ClickHouse");
            return Err(EngineError::SourceUnavailable);
        }
        let mut answer = Self {
            names: Vec::new(),
            types: Vec::new(),
            lines: Lines {
                response,
                held: Vec::new(),
                next: 0,
                max_line,
                is_cut: false,
            },
            is_over: false,
        };
        answer.names = answer.header().await?;
        answer.types = answer.header().await?;
        Ok(answer)
    }

    async fn header(&mut self) -> Result<Vec<String>, EngineError> {
        match self.row().await? {
            Some(Row::Whole(line)) => {
                serde_json::from_str(&line).map_err(|_| EngineError::SourceUnavailable)
            }
            Some(Row::TooLong) => Err(EngineError::OutputTooSmall),
            None => Err(EngineError::SourceUnavailable),
        }
    }

    /// The next row, or `None` after the last. Text that is not UTF-8, which a
    /// `String` may hold, is repaired.
    pub(crate) async fn row(&mut self) -> Result<Option<Row<'_>>, EngineError> {
        let line = loop {
            let Some(line) = self.lines.next().await? else {
                return Ok(None);
            };
            match self.lines.text(&line).first() {
                Some(b'[') if !self.is_over => break line,
                // The totals of `WITH TOTALS`, and the extremes of a profile.
                Some(b'[') => {}
                None | Some(b'\r') => self.is_over = true,
                Some(_) => return Err(self.late_error(line).await),
            }
        };
        if self.lines.is_cut {
            return Ok(Some(Row::TooLong));
        }
        let text = self.lines.text(&line);
        Ok(Some(Row::Whole(String::from_utf8_lossy(text))))
    }

    /// What the text that stands in the place of a row says.
    async fn late_error(&mut self, mut line: Range<usize>) -> EngineError {
        for _ in 0..ERROR_LINES {
            if let Some(number) = number_in(self.lines.text(&line)) {
                return refused(number);
            }
            line = match self.lines.next().await {
                Ok(Some(next)) => next,
                Ok(None) => break,
                Err(error) => return error,
            };
        }
        tracing::warn!("project database answered something else than rows");
        EngineError::SourceUnavailable
    }
}

/// The lines of an answer. It holds one at a time, and what arrived with it.
struct Lines {
    response: Response,
    held: Vec<u8>,
    /// Where in `held` the next line begins.
    next: usize,
    max_line: usize,
    /// The last line was not read to its end, and nothing after it is.
    is_cut: bool,
}

impl Lines {
    /// Where the next line stands, without its line feed.
    async fn next(&mut self) -> Result<Option<Range<usize>>, EngineError> {
        if self.is_cut {
            return Ok(None);
        }
        // What was searched once is not searched again.
        let mut searched = self.next;
        loop {
            let rest = self.held.get(searched..).unwrap_or_default();
            if let Some(length) = rest.iter().position(|&byte| byte == b'\n') {
                let line = self.next..searched + length;
                self.next = line.end + 1;
                return Ok(Some(line));
            }
            self.held.drain(..self.next);
            self.next = 0;
            searched = self.held.len();
            self.is_cut = searched > self.max_line;
            if self.is_cut {
                return Ok(Some(0..searched));
            }
            match self.response.chunk().await {
                Ok(Some(chunk)) => self.held.extend_from_slice(&chunk),
                Ok(None) if searched == 0 => return Ok(None),
                Ok(None) => {
                    self.next = searched;
                    return Ok(Some(0..searched));
                }
                Err(error) => return Err(unavailable(&error)),
            }
        }
    }

    fn text(&self, line: &Range<usize>) -> &[u8] {
        self.held.get(line.clone()).unwrap_or_default()
    }
}

/// The number of the error that this response is, if it is one.
pub(super) fn error_number(response: &Response) -> Option<u32> {
    let number = response.headers().get(NUMBER_HEADER)?;
    number.to_str().ok()?.parse().ok()
}

fn number_in(line: &[u8]) -> Option<u32> {
    let text = std::str::from_utf8(line.strip_prefix(ERROR)?.get(..8)?).ok()?;
    text.split_once('.')?.0.parse().ok()
}

/// The text of an error often quotes the SQL and the values, so only its
/// number is logged.
fn refused(number: u32) -> EngineError {
    tracing::info!(number, "database refused the query");
    match number {
        TIMEOUT_EXCEEDED => EngineError::QueryTimeout,
        SETTING_NOT_ALLOWED => EngineError::SourceAccountRestricted,
        AUTHENTICATION_FAILED | UNKNOWN_DATABASE | TOO_MANY_QUERIES => {
            EngineError::SourceUnavailable
        }
        _ => EngineError::QueryFailed,
    }
}

/// The message of a failed request holds its whole address, with the values of
/// the query in it, so only its kind is logged.
pub(super) fn unavailable(error: &reqwest::Error) -> EngineError {
    let kind = if error.is_connect() {
        "connect"
    } else if error.is_timeout() {
        "timeout"
    } else if error.is_decode() || error.is_body() {
        "broken_off"
    } else {
        "other"
    };
    tracing::warn!(kind, "project database is unavailable");
    EngineError::SourceUnavailable
}
