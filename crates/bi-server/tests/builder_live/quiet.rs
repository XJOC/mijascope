//! What could be wrong without a word: an answer that looks like one, and
//! rows that are not those a number was made of.

use bi_engine::template::{VarKind, Variable};
use bi_store::builder::generate_sql_for;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::rows::plain;
use crate::servers::Asked;
use crate::{Outcome, open, question, read};

/// The query itself was turned away, by the template, the guard or the server.
/// A server that did not answer says nothing about it.
fn refused(error: &str) -> bool {
    ["TemplateNotMultiple", "SqlUnsupported", "QueryFailed"]
        .iter()
        .any(|why| error.contains(why))
}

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
            let both = asked.rows(&sql, &[day(&days)]).await.unwrap_err();
            assert!(refused(&both.to_string()), "{}: {both}", asked.server.name);
        }
    }
}

/// A point of a drawing, in the file the browser's test of `drillQuestion.ts`
/// reads too: the question it is drawn from, split by `part`, counted as `n`
/// and with its ids added up as `ids`, where the point stands, and the
/// question its rows are opened with.
#[derive(Deserialize)]
struct Point {
    name: String,
    question: Value,
    value: Value,
    rows: Value,
}

async fn answer(asked: &Asked<'_>, value: &Value) -> Outcome<Vec<Vec<Option<String>>>> {
    let def = question("orders", value)?;
    let sql = generate_sql_for(asked.server.dialect()?, &def).map_err(|issue| issue.to_string())?;
    Ok(plain(&asked.rows(&sql, &[]).await?))
}

#[tokio::test]
async fn a_point_opens_the_rows_it_counts() {
    let points: Vec<Point> = read("../editor/points.json").unwrap();
    for asked in open().await.unwrap() {
        for point in &points {
            let of = format!("{}: {}", asked.server.name, point.name);
            let counts = answer(&asked, &point.question).await.unwrap();
            // The rows with no value are what a count going up starts from.
            assert!(counts.iter().any(|row| row[0].is_none()), "{of}");
            let at = &plain(&[json!([point.value])])[0][0];
            let counted = counts.iter().find(|row| row[0] == *at).expect(&of);
            // As many others would not be the same rows: their ids say so.
            let rows = answer(&asked, &point.rows).await.unwrap();
            let ids = rows.iter().filter_map(|row| row[0].as_ref());
            let ids: f64 = ids.map(|id| id.parse::<f64>().unwrap()).sum();
            let opened = &plain(&[json!([rows.len(), ids])])[0];
            assert_eq!(counted[1..], opened[..], "{of}");
        }
    }
}
