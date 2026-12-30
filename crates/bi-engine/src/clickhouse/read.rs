//! Reads one query's rows from ClickHouse one at a time, each cell written
//! straight into the output. An answer that is not read to its end closes its
//! connection, and with it ends the query on the server.

use tokio::time::{Instant, timeout_at};

use crate::EngineError;
use crate::clickhouse::answer::Row;
use crate::clickhouse::session::{Client, Session};
use crate::clickhouse::types::{self, Kind};
use crate::executor::{Fetched, Sink};
use crate::limits::Limits;
use crate::template::Rendered;

/// `page_rows` is set for an explorer page, whose query asks for one row
/// more than the page holds.
pub(crate) async fn read(
    client: &Client,
    rendered: &Rendered,
    limits: Limits,
    sink: Sink<'_>,
    page_rows: Option<u64>,
    deadline: Instant,
) -> Result<Fetched, EngineError> {
    let session = client.acquire(deadline).await?;
    let reading = read_rows(&session, rendered, limits, sink, page_rows);
    timeout_at(deadline, reading)
        .await
        .unwrap_or(Err(EngineError::QueryTimeout))
}

async fn read_rows(
    session: &Session<'_>,
    rendered: &Rendered,
    limits: Limits,
    sink: Sink<'_>,
    page_rows: Option<u64>,
) -> Result<Fetched, EngineError> {
    let mut answer = session.ask(rendered, limits.max_bytes).await?;
    let kinds: Vec<Kind> = answer.types.iter().map(|name| types::kind(name)).collect();
    let format = sink.format();
    let mut writer = sink.writer(limits, answer.names.iter().map(String::as_str))?;
    let mut written = 0;
    let mut has_next = false;
    while let Some(row) = answer.row().await? {
        // The row past a full page is read, so the answer ends and its
        // connection serves the next query, but not written.
        if page_rows == Some(written) {
            has_next = true;
            continue;
        }
        written += 1;
        if !writer.begin_row() {
            break;
        }
        match row {
            Row::Whole(line) => types::write_cells(&line, &kinds, format, &mut writer)?,
            Row::TooLong => writer.drop_row(),
        }
        if !writer.end_row() {
            break;
        }
    }
    Ok(Fetched {
        output: writer.finish(),
        has_next,
    })
}
