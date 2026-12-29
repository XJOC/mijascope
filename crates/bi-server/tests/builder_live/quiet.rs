//! What could be wrong without a word: an answer that looks like one, and
//! rows that are not those a number was made of.

use bi_engine::template::{VarKind, Variable};
use bi_store::builder::generate_sql_for;
use serde_json::{Value, json};

use crate::rows::plain;
use crate::servers::Asked;
use crate::{Outcome, open, question};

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

/// A point of a running count over `column`: how the column is split, which
/// way the count goes, where the point stands, and the condition its rows
/// are opened with.
type Point = (
    &'static str,
    (Option<&'static str>, Option<u32>),
    &'static str,
    &'static str,
    (&'static str, &'static str),
);

const MONTHS: (Option<&str>, Option<u32>) = (Some("month"), None);
const FIVES: (Option<&str>, Option<u32>) = (None, Some(5));
const EACH: (Option<&str>, Option<u32>) = (None, None);

const POINTS: [Point; 6] = [
    (
        "created_at",
        MONTHS,
        "asc",
        "2024-02-01",
        ("before", "2024-03-01"),
    ),
    (
        "created_at",
        MONTHS,
        "desc",
        "2024-02-01",
        ("after", "2024-01-31"),
    ),
    ("total", FIVES, "asc", "5.0000", ("lt", "10")),
    ("total", FIVES, "desc", "5.0000", ("gte", "5")),
    ("total", EACH, "asc", "10.0000", ("lte", "10")),
    ("total", EACH, "desc", "10.0000", ("gte", "10")),
];

/// The count at the point, and the number of rows that `drillQuestion.ts`
/// asks for behind it. Going up, the count starts from the rows with no
/// value, so they are asked for too.
fn questions((column, (bucket, width), dir, _, (op, value)): Point) -> [Value; 2] {
    let column = json!({ "table": "orders", "name": column });
    let count = json!([{ "fn": "count", "as": "n" }]);
    let up = dir == "asc";
    let mut conditions = vec![json!({ "column": column, "op": op, "values": [value] })];
    if up {
        conditions.push(json!({ "column": column, "op": "null" }));
    }
    let counted = json!({
        "measures": count, "running": true, "bin_width": width,
        "breakdowns": [{ "column": column, "bucket": bucket, "as": "part" }],
        "sort": [{ "by": { "result": "part" }, "dir": dir }],
    });
    let opened = json!({ "measures": count, "conditions": conditions, "any_of": up.then_some(2) });
    [counted, opened]
}

async fn answer(asked: &Asked<'_>, value: &Value) -> Outcome<Vec<Vec<Option<String>>>> {
    let def = question("orders", value)?;
    let sql = generate_sql_for(asked.server.dialect()?, &def).map_err(|issue| issue.to_string())?;
    Ok(plain(&asked.rows(&sql, &[]).await?))
}

#[tokio::test]
async fn a_running_count_is_the_number_of_rows_its_point_opens() {
    for asked in open().await.unwrap() {
        for point in POINTS {
            let [counted, opened] = questions(point);
            let of = format!("{}: {counted}", asked.server.name);
            let counts = answer(&asked, &counted).await.unwrap();
            assert!(counts.iter().any(|row| row[0].is_none()), "{of}");
            let mut rows = counts.iter();
            let at = rows.find(|row| row[0].as_deref() == Some(point.3));
            let behind = answer(&asked, &opened).await.unwrap();
            assert_eq!(at.unwrap()[1], behind[0][0], "{of}");
        }
    }
}
