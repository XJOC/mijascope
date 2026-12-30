//! One document of an answer, read as it comes. Its rows stand in the list
//! `data` and are handed over one at a time. What stands around them is short,
//! and is kept to be read as a whole.

use std::ops::Range;

use reqwest::Response;
use serde::Deserialize;

use crate::EngineError;
use crate::http::rows::Place;
use crate::http::unavailable;

/// The most that is held of what stands around the rows: the columns, the
/// error, and what the server counts for each stage of the query.
const MAX_AROUND: usize = 2 << 20;

/// What the rows begin with.
const ROWS: &[u8] = b"\"data\":[";

pub(super) struct Document {
    response: Response,
    /// What has arrived, from the row that is being read on.
    held: Vec<u8>,
    /// How much of `held` has been read.
    read: usize,
    place: Place,
    in_rows: bool,
    /// All that was read besides the rows.
    around: Vec<u8>,
    max_row: usize,
}

/// What the reading of a document comes to.
pub(super) enum Found {
    /// The rows begin. What stands before them is read.
    Rows,
    Row(Range<usize>),
    /// The beginning of a row that is longer than what may be held of one.
    /// Nothing after it is read.
    Cut,
    End,
}

/// What stands around the rows.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Around {
    pub(super) columns: Option<Vec<NamedType>>,
    pub(super) next_uri: Option<String>,
    pub(super) error: Option<Failure>,
    /// The list that the rows were taken out of. Anything else in its place is
    /// a way to send rows that was not asked for.
    #[serde(rename = "data")]
    _rows: Option<[(); 0]>,
}

#[derive(Deserialize)]
pub(super) struct NamedType {
    pub(super) name: String,
    #[serde(rename = "type")]
    pub(super) type_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Failure {
    pub(super) error_name: String,
}

impl Document {
    /// `max_row` is the most that is held of one row, besides what arrived
    /// together with its end.
    pub(super) fn new(response: Response, max_row: usize) -> Self {
        Self {
            response,
            held: Vec::new(),
            read: 0,
            place: Place::default(),
            in_rows: false,
            around: Vec::new(),
            max_row,
        }
    }

    /// Goes on with another document, in the memory of this one.
    pub(super) fn turn_to(&mut self, response: Response) {
        self.response = response;
        self.held.clear();
        self.read = 0;
        self.place = Place::default();
        self.in_rows = false;
        self.around.clear();
    }

    pub(super) fn text(&self, row: &Range<usize>) -> &[u8] {
        self.held.get(row.clone()).unwrap_or_default()
    }

    /// What stands around the rows, as far as the document is read.
    pub(super) fn around(&mut self) -> Result<Around, EngineError> {
        let length = self.around.len();
        if self.in_rows {
            self.around.extend_from_slice(b"]}");
        }
        let around = serde_json::from_slice(&self.around);
        self.around.truncate(length);
        around.map_err(|_| not_an_answer())
    }

    pub(super) async fn next(&mut self) -> Result<Found, EngineError> {
        // Where the row that is being read begins, or whatever comes next.
        let mut start = self.read;
        loop {
            while let Some(&byte) = self.held.get(self.read) {
                self.read += 1;
                let before = self.place.depth;
                self.place.pass(char::from(byte));
                let depth = self.place.depth;
                if self.in_rows && depth > 1 {
                    match (before, depth) {
                        (3, 2) => return Ok(Found::Row(start..self.read)),
                        (2, 2) if byte != b',' => return Err(not_an_answer()),
                        (2, 2) => start = self.read,
                        _ => {}
                    }
                    continue;
                }
                start = self.read;
                self.in_rows = false;
                self.around.push(byte);
                match (before, depth) {
                    (1, 2) if self.around.ends_with(ROWS) => {
                        self.in_rows = true;
                        return Ok(Found::Rows);
                    }
                    (1, 0) => {
                        // To the end of the response, so its connection serves
                        // the next one. The document is whole without it.
                        while matches!(self.response.chunk().await, Ok(Some(_))) {}
                        return Ok(Found::End);
                    }
                    _ => {}
                }
            }
            if self.read - start > self.max_row {
                return Ok(Found::Cut);
            }
            if self.around.len() > MAX_AROUND {
                return Err(not_an_answer());
            }
            self.held.drain(..start);
            self.read -= start;
            start = 0;
            let chunk = self.response.chunk().await;
            match chunk.map_err(|error| unavailable(&error))? {
                Some(chunk) => self.held.extend_from_slice(&chunk),
                None => return Err(not_an_answer()),
            }
        }
    }
}

fn not_an_answer() -> EngineError {
    tracing::warn!("project database did not answer as Trino");
    EngineError::SourceUnavailable
}
