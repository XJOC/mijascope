//! The project's tables and columns, read row by row from the
//! `information_schema` of its catalog, which lists what the account may read.
//! These engines know of no keys, and of no number of rows before they count.

use tokio::time::{Instant, timeout_at};

use crate::EngineError;
use crate::explorer::{Catalog, Column, Table};
use crate::http::rows::Row;
use crate::template::BindValue;
use crate::trino::answer::Answer;
use crate::trino::dialect::{literal, place};
use crate::trino::session::Client;
use crate::trino::types;

/// Bounds on one catalog. A column takes about 100 bytes, so a full catalog
/// stays near 2 MB.
const MAX_TABLES: usize = 1_000;
const MAX_COLUMNS: usize = 20_000;

/// The longest row of the two lists. The type of a column may name every part
/// that it is made of.
const MAX_ROW: usize = 1 << 20;

pub(crate) async fn load(
    client: &Client,
    db_name: &str,
    deadline: Instant,
) -> Result<Catalog, EngineError> {
    let schema = schema_text(db_name)?;
    timeout_at(deadline, read_catalog(client, &schema, deadline))
        .await
        .unwrap_or(Err(EngineError::QueryTimeout))
}

/// Whether the catalog and the schema are there. A query that names no table
/// succeeds without them.
pub(crate) async fn check(
    client: &Client,
    db_name: &str,
    deadline: Instant,
) -> Result<(), EngineError> {
    let sql = format!(
        "SELECT schema_name FROM information_schema.schemata WHERE schema_name = {} LIMIT 1",
        schema_text(db_name)?
    );
    let mut is_there = false;
    let asked = each_row(client, &sql, 1, deadline, |_| {
        is_there = true;
        Ok(())
    });
    let asked = timeout_at(deadline, asked).await;
    match asked.unwrap_or(Err(EngineError::QueryTimeout)) {
        Ok(()) if is_there => Ok(()),
        // Presto has one name for all that a query can be wrong in, and only
        // the catalog can be wrong in this one.
        Ok(()) | Err(EngineError::QueryFailed) => Err(EngineError::SourceUnavailable),
        Err(error) => Err(error),
    }
}

/// Every name is kept in small letters, whatever a query writes.
fn schema_text(db_name: &str) -> Result<String, EngineError> {
    let (_, schema) = place(db_name).ok_or(EngineError::SourceNotConfigured)?;
    Ok(literal(&BindValue::Text(schema.to_ascii_lowercase())))
}

async fn read_catalog(
    client: &Client,
    schema: &str,
    deadline: Instant,
) -> Result<Catalog, EngineError> {
    let tables_sql = format!(
        "SELECT table_name, table_type FROM information_schema.tables \
         WHERE table_schema = {schema} ORDER BY table_name LIMIT {}",
        MAX_TABLES + 1
    );
    let mut tables = Vec::new();
    each_row(client, &tables_sql, MAX_TABLES, deadline, |line| {
        let (name, table_type): (String, String) = serde_json::from_str(line)?;
        tables.push(Table {
            name,
            view: table_type == "VIEW",
            approx_rows: None,
            sorted_by: Vec::new(),
            columns: Vec::new(),
            relations: Vec::new(),
        });
        Ok(())
    })
    .await?;
    let mut catalog = Catalog::new(tables);

    let columns_sql = format!(
        "SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns \
         WHERE table_schema = {schema} ORDER BY table_name, ordinal_position LIMIT {}",
        MAX_COLUMNS + 1
    );
    each_row(client, &columns_sql, MAX_COLUMNS, deadline, |line| {
        let (table, name, type_name, nullable): (String, String, String, String) =
            serde_json::from_str(line)?;
        // A table created between the two queries is left out.
        if let Some(table) = catalog.table_mut(&table) {
            table.columns.push(Column {
                name,
                data_type: types::described(&type_name).into_owned(),
                nullable: nullable != "NO",
                primary_key: false,
            });
        }
        Ok(())
    })
    .await?;
    // A table is browsed by the names of its columns, so one without any that
    // can be read has nothing to show.
    catalog.tables.retain(|table| !table.columns.is_empty());
    Ok(catalog)
}

/// Runs one catalog query and hands each row to `on_row`. More than `max`
/// rows fails the whole catalog rather than showing part of it.
async fn each_row(
    client: &Client,
    sql: &str,
    max: usize,
    deadline: Instant,
    mut on_row: impl FnMut(&str) -> Result<(), serde_json::Error>,
) -> Result<(), EngineError> {
    let session = client.acquire(deadline).await?;
    let mut answer = Answer::open(session, sql, MAX_ROW).await?;
    let mut seen = 0;
    while let Some(row) = answer.row().await? {
        seen += 1;
        let line = match row {
            Row::Whole(line) if seen <= max => line,
            _ => {
                tracing::warn!(max, "project catalog is too large");
                return Err(EngineError::CatalogTooLarge);
            }
        };
        on_row(&line).map_err(|_| EngineError::ColumnUnreadable)?;
    }
    Ok(())
}
