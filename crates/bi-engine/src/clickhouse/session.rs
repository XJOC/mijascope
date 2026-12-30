//! One ClickHouse server as a project reaches it. Every query is an HTTP
//! request of its own: the account stands in a header, the settings and the
//! values in the address, and the SQL is the body.

use std::borrow::Cow;
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::Duration;

use reqwest::{Request, Response, Url};
use tokio::sync::{Semaphore, SemaphorePermit};
use tokio::time::{Instant, timeout_at};

use crate::EngineError;
use crate::clickhouse::answer::{self, Answer};
use crate::clickhouse::dialect;
use crate::http::rows::Row;
use crate::http::{self, Address};
use crate::template::{BindValue, Rendered};

/// The names of the columns, then their types, then a line for each row.
const FORMAT: &str = "JSONCompactEachRowWithNamesAndTypes";

/// Asked of every query, whatever the account's own profile says: to stop when
/// the request is gone, to fail rather than answer from a part of the rows,
/// and to write errors and numbers the way they are read here.
const SETTINGS: [(&str, &str); 15] = [
    ("cancel_http_readonly_queries_on_client_close", "1"),
    ("timeout_overflow_mode", "throw"),
    ("timeout_overflow_mode_leaf", "throw"),
    ("read_overflow_mode", "throw"),
    ("read_overflow_mode_leaf", "throw"),
    ("result_overflow_mode", "throw"),
    ("group_by_overflow_mode", "throw"),
    ("sort_overflow_mode", "throw"),
    ("set_overflow_mode", "throw"),
    ("join_overflow_mode", "throw"),
    ("transfer_overflow_mode", "throw"),
    ("distinct_overflow_mode", "throw"),
    ("http_write_exception_in_output_format", "0"),
    ("output_format_json_quote_64bit_integers", "0"),
    ("output_format_decimal_trailing_zeros", "1"),
];

/// The longest address that a request can have, in bytes. The values of the
/// filters stand in it.
const MAX_ADDRESS: usize = 65_534;

/// The level of an account: 0 may do all that it is granted, 1 may not write
/// and may not set anything, and 2 may not write and sets anything but this.
const LEVEL: &str = "SELECT toString(getSetting('readonly'))";

/// The most of an answer to that question.
const LEVEL_LINE: usize = 1024;

/// A project's way to its server. Cloning shares the same connections.
#[derive(Debug, Clone)]
pub(crate) struct Client(Arc<Inner>);

#[derive(Debug)]
struct Inner {
    http: reqwest::Client,
    /// What every request repeats. The account is in a header that `Debug`
    /// does not show.
    request: Request,
    timeout: Duration,
    /// One for every query that may run at once.
    slots: Semaphore,
    /// The account's level, or `UNKNOWN`.
    level: AtomicU8,
}

const UNKNOWN: u8 = u8::MAX;

impl Client {
    /// Connects on the first query. `db_name` is the database of a table that
    /// a query names alone.
    pub(crate) fn new(
        address: Address,
        db_name: &str,
        max_connections: u32,
        timeout: Duration,
    ) -> Result<Self, EngineError> {
        let http = http::client(timeout)?;
        let request = http
            .post(address.url)
            .query(&[("database", db_name), ("default_format", FORMAT)])
            .basic_auth(address.user, address.password)
            .build()
            .map_err(|_| EngineError::SourceNotConfigured)?;
        let slots = usize::try_from(max_connections).unwrap_or(usize::MAX);
        Ok(Self(Arc::new(Inner {
            http,
            request,
            timeout,
            slots: Semaphore::new(slots.clamp(1, Semaphore::MAX_PERMITS)),
            level: AtomicU8::new(UNKNOWN),
        })))
    }

    /// A turn on the project's server, waiting no later than `deadline`.
    pub(crate) async fn acquire(&self, deadline: Instant) -> Result<Session<'_>, EngineError> {
        let inner = &*self.0;
        let acquired = async {
            let slot = inner.slots.acquire().await;
            let slot = slot.map_err(|_| EngineError::SourceUnavailable)?;
            let read_only = inner.read_only().await?;
            Ok(Session {
                inner,
                read_only,
                _slot: slot,
            })
        };
        timeout_at(deadline, acquired)
            .await
            .unwrap_or(Err(EngineError::SourceUnavailable))
    }

    /// Starts no other query. Those that run go on to their end.
    pub(crate) fn close(&self) {
        self.0.slots.close();
    }
}

impl Inner {
    /// The value of `readonly` that every query sends. An account that has 2
    /// may not change it, and is told so in case it is given more rights.
    async fn read_only(&self) -> Result<&'static str, EngineError> {
        let known = self.level.load(Ordering::Relaxed);
        let level = if known == UNKNOWN {
            self.ask_level().await?
        } else {
            known
        };
        Ok(if level == 2 { "2" } else { "1" })
    }

    async fn ask_level(&self) -> Result<u8, EngineError> {
        // With no settings, since an account at level 1 takes none.
        let response = self.send(self.request(LEVEL)?).await?;
        let mut answer = Answer::open(response, LEVEL_LINE).await?;
        let mut level = None;
        while let Some(Row::Whole(line)) = answer.row().await? {
            let [text]: [&str; 1] =
                serde_json::from_str(&line).map_err(|_| EngineError::SourceUnavailable)?;
            level = text.parse().ok();
        }
        match level {
            Some(level @ (0 | 2)) => {
                self.level.store(level, Ordering::Relaxed);
                Ok(level)
            }
            Some(_) => {
                tracing::warn!("the ClickHouse account takes no settings");
                Err(EngineError::SourceAccountRestricted)
            }
            None => Err(EngineError::SourceUnavailable),
        }
    }

    fn request(&self, sql: &str) -> Result<Request, EngineError> {
        // Only a request with a streamed body cannot be copied.
        let mut request = self.request.try_clone().ok_or(EngineError::Unavailable)?;
        *request.body_mut() = Some(sql.to_owned().into());
        Ok(request)
    }

    async fn send(&self, request: Request) -> Result<Response, EngineError> {
        let sent = self.http.execute(request).await;
        sent.map_err(|error| http::unavailable(&error))
    }
}

/// One of the queries that may run at once.
pub(crate) struct Session<'a> {
    inner: &'a Inner,
    read_only: &'static str,
    _slot: SemaphorePermit<'a>,
}

impl Session<'_> {
    /// Sends a query and waits for its answer to begin. `max_line` is the most
    /// that is held of one row.
    pub(crate) async fn ask(
        &self,
        rendered: &Rendered,
        max_line: usize,
    ) -> Result<Answer, EngineError> {
        let mut request = self.inner.request(&rendered.sql)?;
        self.set(request.url_mut(), rendered);
        if request.url().as_str().len() > MAX_ADDRESS {
            return Err(EngineError::SqlTooLong);
        }
        let response = self.inner.send(request).await?;
        if answer::error_number(&response) == Some(answer::READONLY) {
            // The account may have another level by now, so it is asked again.
            self.inner.level.store(UNKNOWN, Ordering::Relaxed);
        }
        Answer::open(response, max_line).await
    }

    fn set(&self, url: &mut Url, rendered: &Rendered) {
        let mut pairs = url.query_pairs_mut();
        pairs.extend_pairs(SETTINGS);
        pairs.append_pair("readonly", self.read_only);
        pairs.append_pair("max_execution_time", &seconds(self.inner.timeout));
        // A read-only query may not set anything in its text, unless the
        // request has set it to the same.
        if !dialect::split_settings(&rendered.sql).1.is_empty() {
            pairs.append_pair(dialect::NULLS_SETTING, "1");
        }
        for (i, value) in rendered.binds.iter().enumerate() {
            pairs.append_pair(&format!("param_p{}", i + 1), &parameter(value));
        }
    }
}

/// Zero means "no limit" to the server, so the timeout is at least one
/// millisecond.
fn seconds(timeout: Duration) -> String {
    let timeout = timeout.max(Duration::from_millis(1));
    timeout.as_secs_f64().to_string()
}

/// A value as the server reads it from the address: with the escapes of its
/// tab-separated format.
fn parameter(value: &BindValue) -> Cow<'_, str> {
    match value {
        BindValue::Text(text) if text.contains(['\\', '\t', '\n', '\0']) => {
            let mut escaped = String::with_capacity(text.len() + 1);
            for c in text.chars() {
                match c {
                    '\\' => escaped.push_str("\\\\"),
                    '\t' => escaped.push_str("\\t"),
                    '\n' => escaped.push_str("\\n"),
                    '\0' => escaped.push_str("\\0"),
                    c => escaped.push(c),
                }
            }
            Cow::Owned(escaped)
        }
        BindValue::Text(text) | BindValue::Date(text) => Cow::Borrowed(text),
        BindValue::Int(number) => Cow::Owned(number.to_string()),
        BindValue::UInt(number) => Cow::Owned(number.to_string()),
        // `Debug` keeps every digit and writes a large number with an exponent.
        BindValue::Float(number) => Cow::Owned(format!("{number:?}")),
    }
}
