//! The servers that take their statements over HTTP, one in a request, and the
//! tables that only they have.

use openidconnect::reqwest;
use serde_json::Value;

use crate::Outcome;
use crate::servers::PLACE;
use crate::shop::{Shop, Spelling};

/// A time that has a zone in the type of its column, the types of text that no
/// other kind has, and the types that hold a day before 1970.
const CLICKHOUSE_ALONE: &str = "
    CREATE TABLE zoned (id INTEGER PRIMARY KEY, at DateTime('Asia/Riyadh'));
    INSERT INTO zoned VALUES (1, '2024-03-01 00:30:00'), (2, '2024-12-31 23:30:00'),
      (3, '2024-03-01 12:00:00');
    CREATE TABLE texts (id INTEGER PRIMARY KEY, choice Enum8('' = 0, 'late' = 1, 'Later' = 2),
      code FixedString(5), known LowCardinality(String));
    INSERT INTO texts VALUES (1, 'late', 'late', 'late'), (2, 'Later', 'Later', 'Later'),
      (3, '', '', '');
    CREATE TABLE old (id INTEGER PRIMARY KEY, day Date32, moment DateTime64(3, 'Asia/Riyadh'));
    INSERT INTO old VALUES (1, '1901-02-03', '1901-02-03 00:00:00'),
      (2, '1965-05-01', '1965-05-01 00:00:00'), (3, '2024-05-01', '2024-05-01 00:00:00')";

/// Times that each keep the zone they were written in, and a text filled up with
/// blanks.
const TRINO_ALONE: [(&str, &str); 2] = [
    (
        "zoned (id, at)",
        "(1, TIMESTAMP '2024-03-01 00:30:00 +03:00'), (2, TIMESTAMP '2024-12-31 23:30:00 -05:00'), \
         (3, TIMESTAMP '2024-03-01 12:00:00 UTC')",
    ),
    (
        "texts (id, code)",
        "(1, CAST('late' AS char(5))), (2, CAST('Later' AS char(5))), (3, CAST('' AS char(5)))",
    ),
];

pub async fn fill_clickhouse(url: &str, shop: &Shop) -> Outcome<()> {
    let tables = shop.script(&Spelling {
        quote: "`",
        stamp: "DateTime",
        zoned: "DateTime('UTC')",
    });
    let place = format!(
        "DROP DATABASE IF EXISTS {PLACE}; CREATE DATABASE {PLACE};
         GRANT SELECT ON {PLACE}.* TO reader"
    );
    run_on_clickhouse(url, "default", &place).await?;
    run_on_clickhouse(url, PLACE, &format!("{tables} {CLICKHOUSE_ALONE}")).await
}

/// The shared tables name no engine, and those with no key are kept in no order.
async fn run_on_clickhouse(url: &str, db_name: &str, script: &str) -> Outcome<()> {
    let http = reqwest::Client::new();
    for statement in script.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        let in_order = !statement.starts_with("CREATE TABLE") || statement.contains("PRIMARY KEY");
        let engine = if in_order {
            ""
        } else {
            " ENGINE = MergeTree ORDER BY tuple()"
        };
        let request = http
            .post(url)
            .body(format!("{statement}{engine}"))
            .query(&[("database", db_name), ("default_table_engine", "MergeTree")]);
        let answer = request.send().await?;
        if !answer.status().is_success() {
            return Err(format!("{}\n{statement:.200}", answer.text().await?).into());
        }
    }
    Ok(())
}

/// `prefix` is what the names of the headers begin with. The schema is in the
/// memory of the server, which is gone with it, so it is made once.
pub async fn fill_trino(url: &str, prefix: &str, shop: &Shop) -> Outcome<()> {
    let place = format!("memory.{PLACE}");
    let shared = shop.casts(
        &place,
        &Spelling {
            quote: "\"",
            stamp: "timestamp",
            zoned: "timestamp with time zone",
        },
    );
    let alone = TRINO_ALONE.map(|(table, rows)| {
        let (name, _) = table.split_once(' ').unwrap_or((table, ""));
        format!("CREATE TABLE {place}.{name} AS SELECT * FROM (VALUES {rows}) AS {table}")
    });
    run_on_trino(url, prefix, &format!("CREATE SCHEMA {place}")).await?;
    for statement in shared.iter().chain(&alone) {
        run_on_trino(url, prefix, statement).await?;
    }
    Ok(())
}

/// The server works on a statement while the next part of its answer is asked
/// for, up to the last.
async fn run_on_trino(url: &str, prefix: &str, statement: &str) -> Outcome<()> {
    let http = reqwest::Client::new();
    let mut request = http
        .post(format!("{url}/v1/statement"))
        .body(statement.to_owned());
    loop {
        let answer = request.header(format!("{prefix}-user"), "root").send();
        let answer: Value = serde_json::from_str(&answer.await?.text().await?)?;
        if let Some(error) = answer.get("error") {
            return Err(format!("{}\n{statement:.200}", error["message"]).into());
        }
        match answer["nextUri"].as_str() {
            Some(next) => request = http.get(next),
            None => return Ok(()),
        }
    }
}
