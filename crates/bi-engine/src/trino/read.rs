//! Reads one query's rows from Trino or Presto one at a time, each cell written
//! straight into the output.

use tokio::time::{Instant, timeout_at};

use crate::EngineError;
use crate::executor::{Fetched, Sink};
use crate::http::rows::Rows;
use crate::limits::Limits;
use crate::template::Rendered;
use crate::trino::answer::Answer;
use crate::trino::session::{Client, Session};
use crate::trino::types;

/// `page_rows` is set for an explorer page, whose query asks for one row
/// more than the page holds. The values of the query stand in its text.
pub(crate) async fn read(
    client: &Client,
    rendered: &Rendered,
    limits: Limits,
    sink: Sink<'_>,
    page_rows: Option<u64>,
    deadline: Instant,
) -> Result<Fetched, EngineError> {
    let session = client.acquire(deadline).await?;
    let reading = read_rows(session, &rendered.sql, limits, sink, page_rows);
    timeout_at(deadline, reading)
        .await
        .unwrap_or(Err(EngineError::QueryTimeout))
}

async fn read_rows(
    session: Session,
    sql: &str,
    limits: Limits,
    sink: Sink<'_>,
    page_rows: Option<u64>,
) -> Result<Fetched, EngineError> {
    let mut answer = Answer::open(session, sql, limits.max_bytes).await?;
    let kinds = answer.types.iter().map(|name| types::kind(name)).collect();
    let mut rows = Rows::new(&answer.names, kinds, limits, sink, page_rows)?;
    while let Some(row) = answer.row().await? {
        if !rows.write(&row)? {
            break;
        }
    }
    Ok(rows.finish())
}
