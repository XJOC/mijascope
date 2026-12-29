//! What could be wrong without a word: an answer that looks like one, and
//! rows that are not those a number was made of.

use bi_engine::template::{VarKind, Variable};
use bi_store::builder::generate_sql_for;
use serde_json::{Value, json};

use crate::rows::plain;
use crate::servers::Asked;
use crate::{open, question};

/// A date filter may let a person pick two days where a condition reads one.
/// Some kinds would read the second as a step or a format, and answer.
#[tokio::test]
async fn two_days_where_one_is_read_are_an_error() {
    let created = json!({ "table": "orders", "name": "created_at" });
    let end = json!([{ "column": created, "op": "filter_range", "to": "day" }]);
    let month = json!([{ "column": created, "op": "filter_month", "filter": "day" }]);
    let days = ["2024-03-05", "2024-04-05"].map(str::to_owned);
    for asked in open().await.unwrap() {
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

async fn asked_for(asked: &Asked<'_>, value: &Value) -> Vec<Vec<Option<String>>> {
    let def = question("orders", value).unwrap();
    let sql = generate_sql_for(asked.server.dialect().unwrap(), &def).unwrap();
    plain(&asked.rows(&sql, &[]).await.unwrap())
}

/// The rows behind a point of a running total, as `drillQuestion.ts` asks for
/// them. Going up, the total starts from the rows with no value; going down
/// it ends with them.
#[tokio::test]
async fn a_running_total_counts_the_rows_its_points_open() {
    let created = json!({ "table": "orders", "name": "created_at" });
    let total = json!({ "table": "orders", "name": "total" });
    let count = json!([{ "fn": "count", "as": "n" }]);
    let running = |column: &Value, bucket: Value, width: Value, dir: &str| {
        let mut question = json!({
            "measures": count, "running": true,
            "breakdowns": [{ "column": column, "bucket": bucket, "as": "part" }],
            "sort": [{ "by": { "result": "part" }, "dir": dir }],
        });
        if !width.is_null() {
            question["bin_width"] = width;
        }
        question
    };
    let up = |column: &Value, op: &str, value: &str| {
        json!({ "measures": count, "any_of": 2, "conditions": [
            { "column": column, "op": op, "values": [value] }, { "column": column, "op": "null" },
        ] })
    };
    let down = |column: &Value, op: &str, value: &str| json!({ "measures": count, "conditions": [{ "column": column, "op": op, "values": [value] }] });
    let none = || Value::Null;
    let month = || json!("month");
    let points = [
        (
            running(&created, month(), none(), "asc"),
            "2024-02-01",
            up(&created, "before", "2024-03-01"),
        ),
        (
            running(&created, month(), none(), "desc"),
            "2024-02-01",
            down(&created, "after", "2024-01-31"),
        ),
        (
            running(&total, none(), json!(5), "asc"),
            "5.0000",
            up(&total, "lt", "10"),
        ),
        (
            running(&total, none(), json!(5), "desc"),
            "5.0000",
            down(&total, "gte", "5"),
        ),
        (
            running(&total, none(), none(), "asc"),
            "10.0000",
            up(&total, "lte", "10"),
        ),
        (
            running(&total, none(), none(), "desc"),
            "10.0000",
            down(&total, "gte", "10"),
        ),
    ];
    for asked in open().await.unwrap() {
        let name = asked.server.name;
        for (question, at, rows) in &points {
            let totals = asked_for(&asked, question).await;
            assert!(
                totals.iter().any(|row| row[0].is_none()),
                "{name}: {question}"
            );
            let point = totals
                .iter()
                .find(|row| row[0].as_deref() == Some(*at))
                .unwrap();
            let opened = asked_for(&asked, rows).await;
            assert_eq!(point[1], opened[0][0], "{name}: {question}");
        }
    }
}
