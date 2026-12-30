//! Where the kinds do not answer alike, and are not meant to.

use bi_store::builder::generate_sql_for;
use serde_json::json;

use crate::rows::plain;
use crate::{open, question};

/// What is not the same, on purpose: each database compares text in its own
/// way, and making them agree would keep its indexes out of the question.
/// MySQL's collations take no notice of capitals nor of the accents of Latin
/// letters. The others compare a text as it is written, and look past capitals
/// only in a search for a part of it, which SQLite does for the English letters
/// alone.
#[tokio::test]
async fn each_kind_reads_text_in_its_own_way() {
    let word = json!({ "table": "words", "name": "word" });
    let sort = json!([{ "by": word, "dir": "asc" }]);
    let ask = |op: &str, text: &str| {
        let condition = json!([{ "column": word, "op": op, "values": [text] }]);
        json!({ "conditions": condition, "columns": [word], "sort": sort })
    };
    let counted = json!({
        "conditions": [{ "column": word, "op": "contains", "values": ["pend"] }],
        "measures": [{ "fn": "count", "as": "n" }],
        "breakdowns": [{ "column": word, "bucket": null, "as": "word" }],
    });
    // The rows on MySQL and MariaDB, on PostgreSQL, on SQLite, on ClickHouse, on
    // Trino and on Presto.
    let questions = [
        (ask("is", "pending"), [2, 1, 1, 1, 1, 1]),
        (counted, [1, 2, 2, 2, 2, 2]),
        (ask("contains", "pend"), [2, 2, 2, 2, 2, 2]),
        (ask("is", "cafe"), [2, 1, 1, 1, 1, 1]),
        (ask("contains", "CAFÉ"), [2, 1, 0, 1, 1, 1]),
        // No kind takes one for the other.
        (ask("contains", "احمد"), [1, 1, 1, 1, 1, 1]),
    ];
    let every = json!({ "columns": [word], "sort": sort });
    for asked in open().await.unwrap() {
        let (name, dialect) = (asked.server.name, asked.server.dialect().unwrap());
        let kinds = [
            "mysql",
            "postgres",
            "sqlite",
            "clickhouse",
            "trino",
            "presto",
        ];
        let at = kinds.iter().position(|kind| *kind == asked.server.kind);
        let at = at.unwrap();
        for (value, rows) in &questions {
            let sql = generate_sql_for(dialect, &question("words", value).unwrap()).unwrap();
            let got = asked.rows(&sql, &[]).await.unwrap();
            assert_eq!(got.len(), rows[at], "{name}: {sql}");
        }
        // The last four put every capital before the first small letter.
        let sql = generate_sql_for(dialect, &question("words", &every).unwrap()).unwrap();
        let got = asked.rows(&sql, &[]).await.unwrap();
        let first = ["apple", "apple", "Café", "Café", "Café", "Café"][at];
        assert_eq!(got[0], json!([first]), "{name}");
    }
}

/// SQLite keeps a time as the text it was given, with its zone when it names
/// one, and a column of ClickHouse may have a zone of its own. A time is counted
/// under the day written there, by which a condition finds it too: in UTC an
/// order made in Riyadh at half past midnight is of the day before.
#[tokio::test]
async fn a_time_that_names_its_zone_is_of_the_day_it_says() {
    let at = json!({ "table": "zoned", "name": "at" });
    let periods = [
        ("day", ["2024-03-01", "2024-12-31"]),
        ("week", ["2024-02-25", "2024-12-29"]),
        ("month", ["2024-03-01", "2024-12-01"]),
        ("quarter", ["2024-01-01", "2024-10-01"]),
    ];
    for asked in open().await.unwrap() {
        if !["sqlite", "clickhouse"].contains(&asked.server.kind) {
            continue;
        }
        let dialect = asked.server.dialect().unwrap();
        for (bucket, [first, last]) in &periods {
            let counted = json!({
                "measures": [{ "fn": "count", "as": "n" }],
                "breakdowns": [{ "column": at, "bucket": bucket, "as": "part" }],
                "sort": [{ "by": { "result": "part" }, "dir": "asc" }],
            });
            let sql = generate_sql_for(dialect, &question("zoned", &counted).unwrap()).unwrap();
            let got = plain(&asked.rows(&sql, &[]).await.unwrap());
            assert_eq!(got, plain(&[json!([first, 2]), json!([last, 1])]), "{sql}");
        }
        let of = json!({ "conditions": [{ "column": at, "op": "on", "values": ["2024-03-01"] }] });
        let sql = generate_sql_for(dialect, &question("zoned", &of).unwrap()).unwrap();
        assert_eq!(asked.rows(&sql, &[]).await.unwrap().len(), 2, "{sql}");
    }
}

/// A column of Trino keeps the zone that each time was written in, and a
/// condition compares it by the server's own, which is UTC here. So that is the
/// day a time is counted under, or a point of a drawing would open other rows.
#[tokio::test]
async fn a_time_of_trino_is_of_the_day_it_is_where_the_server_is() {
    let at = json!({ "table": "zoned", "name": "at" });
    let periods = [
        (
            "day",
            &[("2024-02-29", 1), ("2024-03-01", 1), ("2025-01-01", 1)][..],
        ),
        ("week", &[("2024-02-25", 2), ("2024-12-29", 1)]),
        (
            "month",
            &[("2024-02-01", 1), ("2024-03-01", 1), ("2025-01-01", 1)],
        ),
        ("quarter", &[("2024-01-01", 2), ("2025-01-01", 1)]),
        ("year", &[("2024-01-01", 2), ("2025-01-01", 1)]),
    ];
    for asked in open().await.unwrap() {
        if !["trino", "presto"].contains(&asked.server.kind) {
            continue;
        }
        let dialect = asked.server.dialect().unwrap();
        for (bucket, counts) in periods {
            let counted = json!({
                "measures": [{ "fn": "count", "as": "n" }],
                "breakdowns": [{ "column": at, "bucket": bucket, "as": "part" }],
                "sort": [{ "by": { "result": "part" }, "dir": "asc" }],
            });
            let sql = generate_sql_for(dialect, &question("zoned", &counted).unwrap()).unwrap();
            let got = asked.rows(&sql, &[]).await.unwrap();
            let wanted: Vec<_> = counts.iter().map(|part| json!(part)).collect();
            assert_eq!(got, wanted, "{}: {sql}", asked.server.name);
        }
        for (day, count) in periods[0].1 {
            let of = json!({ "conditions": [{ "column": at, "op": "on", "values": [day] }] });
            let sql = generate_sql_for(dialect, &question("zoned", &of).unwrap()).unwrap();
            let got = asked.rows(&sql, &[]).await.unwrap();
            assert_eq!(got.len(), *count, "{}: {sql}", asked.server.name);
        }
    }
}

/// Some kinds have more than one type for a text. An enum of ClickHouse is
/// compared with its own members alone, and a text of a fixed length ends in the
/// bytes that fill it up, or in blanks.
#[tokio::test]
async fn a_text_is_found_whatever_type_it_is_kept_in() {
    let conditions = [
        (json!({ "op": "is", "values": ["late"] }), vec![1]),
        (json!({ "op": "is_not", "values": ["late"] }), vec![2, 3]),
        (json!({ "op": "contains", "values": ["LATE"] }), vec![1, 2]),
        (json!({ "op": "starts_with", "values": ["la"] }), vec![1, 2]),
        (json!({ "op": "empty" }), vec![3]),
        (json!({ "op": "not_empty" }), vec![1, 2]),
    ];
    let id = json!({ "table": "texts", "name": "id" });
    for asked in open().await.unwrap() {
        let columns = match asked.server.kind {
            "clickhouse" => &["choice", "code", "known"][..],
            "trino" | "presto" => &["code"],
            _ => continue,
        };
        for column in columns {
            for (condition, ids) in &conditions {
                let mut condition = condition.clone();
                condition["column"] = json!({ "table": "texts", "name": column });
                let asks = json!({
                    "conditions": [condition], "columns": [id], "sort": [{ "by": id, "dir": "asc" }]
                });
                let def = question("texts", &asks).unwrap();
                let sql = generate_sql_for(asked.server.dialect().unwrap(), &def).unwrap();
                let got = asked.rows(&sql, &[]).await.unwrap();
                let wanted: Vec<_> = ids.iter().map(|id| json!([id])).collect();
                assert_eq!(got, wanted, "{}: {sql}", asked.server.name);
            }
        }
    }
}

/// A `Date` of ClickHouse begins in 1970, and the other types of a day reach
/// back. What is counted back from today has to reach as far.
#[tokio::test]
async fn the_last_years_go_back_before_1970() {
    // The rows are of 1901, of 1965 and of 2024.
    let periods = [
        ("year", 100, 2),
        ("quarter", 400, 2),
        ("month", 1000, 2),
        ("day", 1000, 1),
        ("year", 1000, 3),
    ];
    for asked in open().await.unwrap() {
        if asked.server.kind != "clickhouse" {
            continue;
        }
        for column in ["day", "moment"] {
            for (unit, count, rows) in periods {
                let last = json!({ "conditions": [{
                    "column": { "table": "old", "name": column },
                    "op": "last", "unit": unit, "count": count, "current": true,
                }] });
                let def = question("old", &last).unwrap();
                let sql = generate_sql_for(asked.server.dialect().unwrap(), &def).unwrap();
                let got = asked.rows(&sql, &[]).await.unwrap();
                assert_eq!(got.len(), rows, "{}: {sql}", asked.server.name);
            }
        }
    }
}
