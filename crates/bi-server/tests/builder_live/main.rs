//! The question builder on a real server of every kind it writes for: each
//! shared case, written for that kind, runs through the engine as a card does,
//! and has to come back with the rows MySQL gives. `just test-db` starts the
//! servers.
#![cfg(feature = "live-builder")]

mod rows;
mod servers;
mod shop;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use bi_engine::template::{VarKind, Variable};
use bi_store::builder::{BuilderDef, DIALECTS, Rule, generate_sql_for};
use rows::{difference, plain};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use servers::{Asked, SERVERS};
use shop::Shop;

type Outcome<T> = Result<T, Box<dyn std::error::Error>>;

#[derive(Deserialize)]
struct Case {
    name: String,
    #[serde(default)]
    filters: Vec<Filter>,
    def: BuilderDef,
}

#[derive(Deserialize)]
struct Filter {
    name: String,
    kind: String,
}

/// The SQL a person writes into a computed column is each kind's own.
#[derive(Deserialize, Default)]
struct Expected {
    exprs: HashMap<String, String>,
}

fn read<T: DeserializeOwned>(name: &str) -> Outcome<T> {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../frontend/src/features/builder");
    Ok(serde_json::from_str(&std::fs::read_to_string(
        folder.join(name),
    )?)?)
}

fn cases() -> Outcome<Vec<Case>> {
    let mut all: Vec<Case> = read("cases.json")?;
    all.extend(read::<Vec<Case>>("cases.more.json")?);
    Ok(all)
}

/// The case as somebody asks it on a database of this kind.
fn on_kind(kind: &str, def: &BuilderDef) -> Outcome<BuilderDef> {
    let Expected { exprs } = match kind {
        "mysql" => Expected::default(),
        kind => read(&format!("cases.{kind}.json"))?,
    };
    let mut def = def.clone();
    let mut stage = Some(&mut def);
    while let Some(at) = stage {
        for computed in &mut at.computed {
            if let Some(own) = exprs.get(&computed.name) {
                computed.expr.clone_from(own);
            }
        }
        stage = at.source.as_deref_mut();
    }
    Ok(def)
}

const FILLED: [(&str, &[&str]); 5] = [
    ("city", &["Riyadh", "Jeddah"]),
    ("min_total", &["10", "5"]),
    ("from", &["2024-01-01"]),
    ("to", &["2024-03-31"]),
    ("month", &["2024-03-05"]),
];

/// What a board sends with the case: every filter, with its values or empty.
fn sent(case: &Case, sql: &str, filled: bool) -> Vec<(String, VarKind, bool, Vec<String>)> {
    let one = |filter: &Filter| {
        let many = sql.contains(&format!("IN ({{{{{}}}}})", filter.name));
        let values = FILLED
            .iter()
            .find(|(name, _)| filled && *name == filter.name);
        let values = values.map_or(&[][..], |(_, values)| values);
        let kind = match filter.kind.as_str() {
            "number" => VarKind::Number,
            "date" => VarKind::Date,
            _ => VarKind::Text,
        };
        let count = if many {
            values.len()
        } else {
            values.len().min(1)
        };
        let values = values[..count].iter().map(|v| (*v).to_owned()).collect();
        (filter.name.clone(), kind, many, values)
    };
    case.filters.iter().map(one).collect()
}

/// `None` where this kind has no answer and says so.
async fn answer(asked: &Asked<'_>, case: &Case, filled: bool) -> Outcome<Option<Vec<Value>>> {
    let def = on_kind(asked.server.kind, &case.def)?;
    let sql = match generate_sql_for(asked.server.dialect()?, &def) {
        Ok(sql) => sql,
        Err(issue) if issue.rule == Rule::Unsupported => return Ok(None),
        Err(issue) => return Err(format!("{}: {issue}", case.name).into()),
    };
    let sent = sent(case, &sql, filled);
    let vars: Vec<Variable<'_>> = sent
        .iter()
        .map(|(name, kind, multiple, values)| Variable {
            name,
            kind: *kind,
            multiple: *multiple,
            values,
        })
        .collect();
    asked.rows(&sql, &vars).await.map(Some)
}

/// Every server with the shared rows in it. The tests share them, and each
/// has its own connections.
async fn open() -> Outcome<Vec<Asked<'static>>> {
    static FILLED: tokio::sync::Mutex<bool> = tokio::sync::Mutex::const_new(false);
    let mut filled = FILLED.lock().await;
    if !*filled {
        let shop = Shop::open().await?;
        for server in &SERVERS {
            server.fill(&shop).await?;
        }
        *filled = true;
    }
    SERVERS.iter().map(Asked::new).collect()
}

#[tokio::test]
async fn every_question_has_the_same_answer_on_every_server() {
    let servers = open().await.unwrap();
    let (first, others) = servers.split_first().unwrap();
    let (mut wrong, mut empty, mut refused) = (Vec::new(), Vec::new(), BTreeSet::new());
    let mut compared = BTreeMap::new();
    let cases = cases().unwrap();
    for case in &cases {
        for filled in [false, true] {
            if filled && case.filters.is_empty() {
                continue;
            }
            let wanted = answer(first, case, filled).await.unwrap().unwrap();
            if wanted.is_empty() {
                empty.push(&case.name);
            }
            for other in others {
                let name = other.server.name;
                match answer(other, case, filled).await {
                    Ok(None) => _ = refused.insert((name, case.name.as_str())),
                    Ok(Some(got)) => {
                        *compared.entry(name).or_insert(0) += 1;
                        if let Some(how) = difference(&case.def, &wanted, &got) {
                            wrong.push(format!("{name}, {} (filled: {filled}): {how}", case.name));
                        }
                    }
                    Err(err) => wrong.push(format!("{}: {err}", case.name)),
                }
            }
        }
    }
    println!("compared: {compared:?}");
    assert!(wrong.is_empty(), "{}", wrong.join("\n\n"));
    // Two empty answers agree whatever the SQL says.
    assert!(empty.is_empty(), "answers with no rows: {empty:?}");
    assert_eq!(
        refused,
        BTreeSet::from([("SQLite", "a standard deviation")])
    );
}

fn question(table: &str, value: &Value) -> Outcome<BuilderDef> {
    let mut whole = json!({
        "version": 1, "table": table, "joins": [], "computed": [], "conditions": [],
        "measures": [], "breakdowns": [], "columns": [], "sort": [], "limit": null,
    });
    for (field, part) in value.as_object().into_iter().flatten() {
        whole[field] = part.clone();
    }
    Ok(serde_json::from_value(whole)?)
}

/// Fourteen years of days, each on its own and one second before its end.
#[tokio::test]
async fn every_period_starts_on_the_same_day_on_every_server() {
    let servers = open().await.unwrap();
    for column in ["day", "moment"] {
        let column = json!({ "table": "days", "name": column });
        let periods = ["day", "week", "month", "quarter", "year"].map(
            |bucket| json!({ "column": column, "bucket": bucket, "as": format!("by_{bucket}") }),
        );
        let def = question("days", &json!({ "breakdowns": periods })).unwrap();
        let mut wanted = Vec::new();
        for asked in &servers {
            let name = asked.server.name;
            let sql = generate_sql_for(asked.server.dialect().unwrap(), &def).unwrap();
            let got = asked.rows(&sql, &[]).await.unwrap();
            assert_eq!(got.len(), 5114, "{name}");
            if wanted.is_empty() {
                wanted = got;
            } else {
                assert_eq!(difference(&def, &wanted, &got), None, "{name}, {column}");
            }
        }
        // 2024-02-29 was a Thursday, and its week starts on a Sunday.
        let leap = [
            "2024-02-29",
            "2024-02-25",
            "2024-02-01",
            "2024-01-01",
            "2024-01-01",
        ];
        assert!(plain(&wanted).iter().any(|row| *row == leap));
    }
}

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

/// The screens decide what a column offers from the name of its type alone.
#[tokio::test]
async fn the_table_of_differences_knows_the_types_each_server_names() {
    let kinds = [
        ("id", "numbers"),
        ("total", "numbers"),
        ("status", "words"),
        ("created_at", "dates"),
        ("delivered_on", "dates"),
        ("seen_at", "dates"),
    ];
    for asked in open().await.unwrap() {
        let row = serde_json::to_value(asked.server.dialect().unwrap()).unwrap();
        let columns = asked.columns("orders").await.unwrap();
        for (name, field) in kinds {
            let column = columns.iter().find(|c| c.name == name).unwrap();
            let known = row[field].as_array().unwrap();
            let of = format!("{}: {name} is {}", asked.server.name, column.data_type);
            assert!(known.contains(&json!(column.data_type)), "{of}");
        }
    }
}

/// A row added to the table without a server here would reach people untried.
#[test]
fn every_kind_the_builder_writes_for_has_a_server_here() {
    let written: BTreeSet<_> = DIALECTS.iter().map(|(kind, _)| *kind).collect();
    let tried: BTreeSet<_> = SERVERS.iter().map(|server| server.kind).collect();
    assert_eq!(written, tried);
}
