//! The project's tables and columns, read row by row from `system.tables` and
//! `system.columns`, which list only what the account may read. ClickHouse has
//! no foreign keys, so there are no relations.

use tokio::time::{Instant, timeout_at};

use crate::EngineError;
use crate::clickhouse::answer::Row;
use crate::clickhouse::session::{Client, Session};
use crate::clickhouse::types;
use crate::explorer::{Catalog, Column, Table};
use crate::template::{BindValue, Rendered};

/// Bounds on one catalog. A column takes about 100 bytes, so a full catalog
/// stays near 2 MB.
const MAX_TABLES: i64 = 1_000;
const MAX_COLUMNS: i64 = 20_000;

/// The longest row of the two lists. The type of a column may name every value
/// of an enum.
const MAX_LINE: usize = 1 << 20;

/// A materialized view may keep its rows in a hidden table beside it.
const TABLES: &str = "SELECT name, engine, total_rows, sorting_key FROM system.tables \
     WHERE database = {p1:String} AND NOT startsWith(name, '.inner') \
     ORDER BY name LIMIT {p2:Int64}";

/// An ephemeral column takes a value when a row is added, and keeps none.
const COLUMNS: &str = "SELECT table, name, type FROM system.columns \
     WHERE database = {p1:String} AND NOT startsWith(table, '.inner') \
     AND default_kind != 'EPHEMERAL' ORDER BY table, position LIMIT {p2:Int64}";

const VIEWS: [&str; 4] = ["View", "MaterializedView", "LiveView", "WindowView"];

/// Holds the state of a calculation, which has no text to show.
const UNREADABLE: &str = "AggregateFunction";

pub(crate) async fn load(
    client: &Client,
    db_name: &str,
    deadline: Instant,
) -> Result<Catalog, EngineError> {
    let session = client.acquire(deadline).await?;
    timeout_at(deadline, read_catalog(&session, db_name))
        .await
        .unwrap_or(Err(EngineError::QueryTimeout))
}

async fn read_catalog(session: &Session<'_>, db_name: &str) -> Result<Catalog, EngineError> {
    let mut tables = Vec::new();
    each_row(session, TABLES, db_name, MAX_TABLES, |line| {
        let (name, engine, rows, key): (String, String, Option<u64>, String) =
            serde_json::from_str(line)?;
        let view = VIEWS.contains(&engine.as_str());
        tables.push(Table {
            name,
            view,
            approx_rows: rows.filter(|_| !view),
            sorted_by: key.split(", ").map(unquoted).collect(),
            columns: Vec::new(),
            relations: Vec::new(),
        });
        Ok(())
    })
    .await?;
    let mut catalog = Catalog::new(tables);

    each_row(session, COLUMNS, db_name, MAX_COLUMNS, |line| {
        let (table, name, type_name): (String, String, String) = serde_json::from_str(line)?;
        let (data_type, nullable) = types::described(&type_name);
        // A table created between the two queries is left out.
        if data_type != UNREADABLE
            && let Some(table) = catalog.table_mut(&table)
        {
            table.columns.push(Column {
                name,
                data_type: data_type.to_owned(),
                nullable,
                // What the server calls one is what the rows are sorted by.
                primary_key: false,
            });
        }
        Ok(())
    })
    .await?;
    // A table is browsed by the names of its columns, so one without any that
    // can be read has nothing to show.
    catalog.tables.retain(|table| !table.columns.is_empty());
    for table in &mut catalog.tables {
        keep_columns(table);
    }
    Ok(catalog)
}

fn unquoted(part: &str) -> String {
    part.trim_matches('`').to_owned()
}

/// A table may be sorted by what it calculates, such as `toDate(created_at)`.
/// The order of its columns ends there.
fn keep_columns(table: &mut Table) {
    let is_column = |name: &&String| table.columns.iter().any(|column| column.name == **name);
    let columns = table.sorted_by.iter().take_while(is_column).count();
    table.sorted_by.truncate(columns);
}

/// Runs one catalog query and hands each row to `on_row`. More than `max`
/// rows fails the whole catalog rather than showing part of it.
async fn each_row(
    session: &Session<'_>,
    sql: &str,
    db_name: &str,
    max: i64,
    mut on_row: impl FnMut(&str) -> Result<(), serde_json::Error>,
) -> Result<(), EngineError> {
    let rendered = Rendered {
        sql: sql.to_owned(),
        binds: vec![BindValue::Text(db_name.to_owned()), BindValue::Int(max + 1)],
    };
    let mut answer = session.ask(&rendered, MAX_LINE).await?;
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
