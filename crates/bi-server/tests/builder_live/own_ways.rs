//! Where the kinds do not answer alike, and are not meant to.

use bi_engine::template::{VarKind, Variable};
use bi_store::builder::generate_sql_for;
use serde_json::json;

use crate::{open, question};

/// What is not the same, on purpose: each database compares text in its own
/// way, and making them agree would keep its indexes out of the question.
/// MySQL's collations take no notice of capitals nor of the accents of Latin
/// letters. PostgreSQL and SQLite compare a text as it is written, and look
/// past capitals only in a search for a part of it, which SQLite does for
/// the English letters alone.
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
    // The rows on MySQL and MariaDB, on PostgreSQL and on SQLite.
    let questions = [
        (ask("is", "pending"), [2, 1, 1]),
        (counted, [1, 2, 2]),
        (ask("contains", "pend"), [2, 2, 2]),
        (ask("is", "cafe"), [2, 1, 1]),
        (ask("contains", "CAFÉ"), [2, 1, 0]),
        // No kind takes one for the other.
        (ask("contains", "احمد"), [1, 1, 1]),
    ];
    let every = json!({ "columns": [word], "sort": sort });
    for asked in open().await.unwrap() {
        let (name, dialect) = (asked.server.name, asked.server.dialect().unwrap());
        let kinds = ["mysql", "postgres", "sqlite"];
        let at = kinds.iter().position(|kind| *kind == asked.server.kind);
        let at = at.unwrap();
        for (value, rows) in &questions {
            let sql = generate_sql_for(dialect, &question("words", value).unwrap()).unwrap();
            let got = asked.rows(&sql, &[]).await.unwrap();
            assert_eq!(got.len(), rows[at], "{name}: {sql}");
        }
        // SQLite puts every capital before the first small letter.
        let sql = generate_sql_for(dialect, &question("words", &every).unwrap()).unwrap();
        let got = asked.rows(&sql, &[]).await.unwrap();
        let first = ["apple", "apple", "Café"][at];
        assert_eq!(got[0], json!([first]), "{name}");
    }
}

/// A date filter may let a person pick two days where a condition reads one,
/// and an answer with no rows would look like an answer. MySQL is left out:
/// its text does not change, and `MariaDB` takes the second day for a format.
#[tokio::test]
async fn two_days_where_one_is_read_are_an_error() {
    let created = json!({ "table": "orders", "name": "created_at" });
    let end = json!([{ "column": created, "op": "filter_range", "to": "day" }]);
    let month = json!([{ "column": created, "op": "filter_month", "filter": "day" }]);
    let days = ["2024-03-05", "2024-04-05"].map(str::to_owned);
    let servers = open().await.unwrap();
    for asked in servers.iter().filter(|asked| asked.server.kind != "mysql") {
        for conditions in [&end, &month] {
            let def = question("orders", &json!({ "conditions": conditions })).unwrap();
            let sql = generate_sql_for(asked.server.dialect().unwrap(), &def).unwrap();
            let day = |values| Variable {
                name: "day",
                kind: VarKind::Date,
                multiple: true,
                values,
            };
            let one = asked.rows(&sql, &[day(&days[..1])]).await.unwrap();
            assert!(!one.is_empty(), "{}: {sql}", asked.server.name);
            let both = asked.rows(&sql, &[day(&days)]).await;
            assert!(both.is_err(), "{}: {sql}", asked.server.name);
        }
    }
}
