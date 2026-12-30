//! Reads one query's rows from ClickHouse one at a time, each cell written
//! straight into the output. An answer that is not read to its end closes its
//! connection, and with it ends the query on the server.

use tokio::time::{Instant, timeout_at};

use crate::EngineError;
use crate::clickhouse::session::{Client, Session};
use crate::clickhouse::types;
use crate::executor::{Fetched, Sink};
use crate::http::rows::Rows;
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
    let kinds = answer.types.iter().map(|name| types::kind(name)).collect();
    let mut rows = Rows::new(&answer.names, kinds, limits, sink, page_rows)?;
    while let Some(row) = answer.row().await? {
        if !rows.write(&row)? {
            break;
        }
    }
    Ok(rows.finish())
}
