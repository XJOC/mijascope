//! Presses every cell of an answer as a person does on a board, and expects
//! the rows whose cell reads the same: all of them, and no others. The page
//! sends the text of the cell it drew, which is not always the text the
//! database would write, so each kind is asked with the types it spells its
//! own way. A blob and text that is not UTF-8 are left out: their cells do
//! not hold the whole value.

#[cfg(test)]
mod sqlite_support;

use bi_engine::drill::RowsBy;
use bi_engine::executor::{Execution, Format, Query, execute, execute_by};
use bi_engine::limits::QueryLimiter;
#[cfg(any(
    feature = "live-db",
    feature = "live-postgres",
    feature = "live-clickhouse",
    feature = "live-trino"
))]
use bi_engine::source::{Connection, SourceKind};
use bi_engine::source::{ProjectSource, Sources};
use serde::de::DeserializeOwned;
use serde_json::Value;
use sqlite_support::{json_of, sales};

/// What JavaScript's `String()` gives for a cell of the answer.
fn as_sent(cell: &Value) -> String {
    let Some(number) = cell.as_f64() else {
        return cell
            .as_str()
            .map_or_else(|| cell.to_string(), str::to_owned);
    };
    if number != 0.0 && number.abs() < 1e-6 {
        format!("{number:e}")
    } else if number.abs() >= 1e21 {
        format!("{number:e}").replace('e', "e+")
    } else {
        number.to_string()
    }
}

/// One list of the answer. Empty when it is not one, which the caller's
/// assertions report.
fn list<T: DeserializeOwned>(execution: &Execution, name: &str) -> Vec<T> {
    serde_json::from_value(json_of(execution)[name].clone()).unwrap_or_default()
}

/// `sql` gives an `id` in order, then the columns to press.
async fn every_cell_opens_its_own_rows(project: &ProjectSource, sql: &str) {
    let (sources, limiter) = (Sources::new(), QueryLimiter::new(4));
    let query = Query {
        sql,
        vars: &[],
        format: Format::Json,
    };
    let answer = execute(&sources, &limiter, project, &query).await;
    let columns: Vec<String> = list(&answer, "columns");
    let rows: Vec<Vec<Value>> = list(&answer, "rows");
    assert!(columns.len() > 1, "{sql}");
    let mut wrong = Vec::new();
    for (i, column) in columns.iter().enumerate().skip(1) {
        let mut values: Vec<String> = rows
            .iter()
            .filter(|row| !row[i].is_null())
            .map(|row| as_sent(&row[i]))
            .collect();
        assert!(!values.is_empty(), "{column} has nothing to press");
        values.sort();
        values.dedup();
        for value in &values {
            let by = [RowsBy { column, value }];
            let opened = execute_by(&sources, &limiter, project, &query, &by).await;
            let opened: Vec<Vec<Value>> = list(&opened, "rows");
            // A database may drop the order of a query it reads from.
            let mut opened: Vec<_> = opened.iter().map(|row| row[0].as_i64()).collect();
            opened.sort_unstable();
            let expected: Vec<_> = rows
                .iter()
                .filter(|row| !row[i].is_null() && as_sent(&row[i]) == *value)
                .map(|row| row[0].as_i64())
                .collect();
            if opened != expected {
                wrong.push(format!("{column} = {value}: {opened:?}, not {expected:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn a_number_is_sent_as_javascript_writes_it() {
    for (json, sent) in [
        ("80", "80"),
        ("-0.5", "-0.5"),
        ("100000000000000000000", "100000000000000000000"),
        ("1000000000000000000000", "1e+21"),
        ("0.000001", "0.000001"),
        ("0.00000015", "1.5e-7"),
        ("true", "true"),
        ("\"47.10\"", "47.10"),
    ] {
        assert_eq!(as_sent(&serde_json::from_str(json).unwrap()), sent);
    }
}

#[tokio::test]
async fn on_sqlite() {
    every_cell_opens_its_own_rows(
        &sales(1),
        "SELECT id, c_int, c_real, c_null, c_date, c_datetime, c_ts, c_bool, c_tiny, c_dec, \
                c_sized, CASE id WHEN 3 THEN NULL ELSE c_text END AS words, \
                CASE id WHEN 4 THEN NULL ELSE c_any END AS anything \
         FROM types ORDER BY id",
    )
    .await;
    every_cell_opens_its_own_rows(
        &sales(1),
        "SELECT id, total, status, created_at, shipped, paid, total / 8 AS eighth, \
                CASE paid WHEN 1 THEN 'true' ELSE 'false' END AS word \
         FROM orders ORDER BY id",
    )
    .await;
}

/// The project of the server that `MIJHAR_TEST_URL` names.
#[cfg(any(
    feature = "live-db",
    feature = "live-postgres",
    feature = "live-clickhouse",
    feature = "live-trino"
))]
fn live(kind: SourceKind, db_name: &str) -> ProjectSource {
    ProjectSource {
        kind,
        connection: Connection::EnvUrl("MIJHAR_TEST_URL".to_owned()),
        db_name: db_name.to_owned(),
        ..sales(1)
    }
}

#[cfg(feature = "live-db")]
#[tokio::test]
async fn on_mysql_and_mariadb() {
    let project = live(SourceKind::MySql, "mijhar_test");
    every_cell_opens_its_own_rows(&project, "SELECT * FROM types ORDER BY id").await;
    every_cell_opens_its_own_rows(&project, "SELECT * FROM marks ORDER BY id").await;
    // A window makes the server keep the rows in a table of its own.
    every_cell_opens_its_own_rows(
        &project,
        "SELECT id, yes, word, f, doc, COUNT(*) OVER (PARTITION BY yes) AS alike \
         FROM marks ORDER BY id",
    )
    .await;
}

#[cfg(feature = "live-postgres")]
#[tokio::test]
async fn on_postgres() {
    let project = live(SourceKind::Postgres, "shop");
    every_cell_opens_its_own_rows(&project, "SELECT * FROM types ORDER BY id").await;
    every_cell_opens_its_own_rows(
        &project,
        "SELECT * FROM (VALUES \
           (1, true, 'true', 0.1::real, 1e15::float8, 1.50::numeric, 'ab'::char(3), \
            '10.0.0.1'::inet, '2024-05-06 07:08:09'::timestamp, \
            '2024-05-06 07:08:09+00'::timestamptz, '2024-05-06T07:08:09'), \
           (2, false, 'false', 1234567, 0.1, 1234567, 'abc', '10.0.0.1/8', \
            '2024-05-06 07:08:09.5', '2024-05-06 07:08:09.5+00', '2024-05-06'), \
           (3, true, 'ab', 1.5e-7, 80, 1.5, 'a', '::1', '2024-05-06', '2024-05-06 00:00+03', 'ab ') \
         ) AS t (id, yes, word, f4, f8, price, code, address, moment, instant, spelled) \
         ORDER BY id",
    )
    .await;
}

#[cfg(feature = "live-clickhouse")]
#[tokio::test]
async fn on_clickhouse() {
    let project = live(SourceKind::ClickHouse, "shop");
    every_cell_opens_its_own_rows(&project, "SELECT * FROM types ORDER BY id").await;
    every_cell_opens_its_own_rows(&project, "SELECT * FROM marks ORDER BY id").await;
    every_cell_opens_its_own_rows(
        &project,
        "SELECT id, price / 3 AS part, toFloat32(d) AS small, d * f AS product, \
                toStartOfMonth(moment) AS month, toDecimal128(money, 9) AS exact, \
                count() OVER (PARTITION BY yes) AS alike, toNullable(word) AS spelled \
         FROM marks ORDER BY id",
    )
    .await;
    // A NUL is a letter as any other, but for those that fill a `FixedString`.
    every_cell_opens_its_own_rows(
        &project,
        "SELECT id, ['a', concat('a', char(0), 'b'), concat('a', char(0))][id] AS word, \
                toFixedString(word, 4) AS code \
         FROM marks WHERE id <= 3 ORDER BY id",
    )
    .await;
}

/// Left out are the cells whose text the server gives in more than one way: a
/// row, bytes, and a span of time.
#[cfg(feature = "live-trino")]
#[tokio::test]
async fn on_trino_and_presto() {
    let kind = std::env::var("MIJHAR_TEST_KIND").unwrap();
    let project = live(SourceKind::from_name(&kind).unwrap(), "memory.shop");
    every_cell_opens_its_own_rows(
        &project,
        "SELECT id, c_tiny, c_small, c_int, c_big, c_dec, c_wide, c_real, c_double, c_bool, c_text, \
                c_varchar, c_char, c_json, c_date, c_time, c_stamp, c_zoned, c_riyadh, c_uuid, c_ip, \
                c_array, c_map \
         FROM types ORDER BY id",
    )
    .await;
    every_cell_opens_its_own_rows(&project, "SELECT * FROM marks ORDER BY id").await;
    every_cell_opens_its_own_rows(
        &project,
        "SELECT id, price / 3 AS part, CAST(d AS real) AS small, d * f AS product, \
                date_trunc('month', moment) AS month, avg(price) OVER () AS mean, \
                count(*) OVER (PARTITION BY yes) AS alike, CAST(word AS varchar(5)) AS cut, \
                at_timezone(zoned, 'America/New_York') AS there, day = DATE '2024-05-06' AS that_day \
         FROM marks ORDER BY id",
    )
    .await;
}
