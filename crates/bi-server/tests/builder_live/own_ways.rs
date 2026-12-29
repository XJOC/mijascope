//! Where the kinds do not answer alike, and are not meant to.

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
