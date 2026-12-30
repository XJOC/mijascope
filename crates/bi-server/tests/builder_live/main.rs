//! The question builder on a real server of every kind it writes for: each
//! shared case, written for that kind, runs through the engine as a card does,
//! and has to come back with the rows MySQL gives. `just test-db` starts the
//! servers.
#![cfg(feature = "live-builder")]

mod over_http;
mod own_ways;
mod quiet;
mod rows;
mod servers;
mod shop;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use bi_engine::template::{VarKind, Variable};
use bi_store::builder::{BuilderDef, DIALECTS, Op, Rule, generate_sql_for};
use rows::{difference, plain};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use servers::{Answer, Asked, SERVERS, Server};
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

const FILLED: [(&str, &[&str]); 6] = [
    ("city", &["Riyadh", "Jeddah"]),
    ("min_total", &["10", "5"]),
    ("from", &["2024-01-01"]),
    ("to", &["2024-03-31"]),
    ("month", &["2024-03-05"]),
    ("how_many", &["3", "6"]),
];

/// The filters somebody picked a value for: none, each alone, and all of them.
/// Every condition on a filter stands or falls by itself.
fn picks(case: &Case) -> BTreeSet<Vec<&str>> {
    let all: Vec<&str> = case.filters.iter().map(|f| f.name.as_str()).collect();
    let each = all.iter().map(|name| vec![*name]);
    BTreeSet::from_iter(each.chain([Vec::new(), all.clone()]))
}

/// Whether a stage of the question reads the filter as a list of values.
fn is_list(def: &BuilderDef, filter: &str) -> bool {
    let lists = |d: &BuilderDef| {
        let mut own = d.conditions.iter().filter(|c| c.op == Op::Filter);
        own.any(|c| c.filter.as_deref() == Some(filter))
    };
    lists(def) || def.source.as_deref().is_some_and(|d| is_list(d, filter))
}

/// What a board sends with the case: every filter, with its values or empty.
fn sent(case: &Case, picked: &[&str]) -> Vec<(String, VarKind, bool, Vec<String>)> {
    let one = |filter: &Filter| {
        let many = is_list(&case.def, &filter.name);
        let values = FILLED
            .iter()
            .find(|(name, _)| *name == filter.name && picked.contains(name));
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
async fn answer(asked: &Asked<'_>, case: &Case, picked: &[&str]) -> Outcome<Option<Answer>> {
    let def = on_kind(asked.server.kind, &case.def)?;
    let sql = match generate_sql_for(asked.server.dialect()?, &def) {
        Ok(sql) => sql,
        Err(issue) if issue.rule == Rule::Unsupported => return Ok(None),
        Err(issue) => return Err(format!("{}: {issue}", case.name).into()),
    };
    let sent = sent(case, picked);
    let vars: Vec<Variable<'_>> = sent
        .iter()
        .map(|(name, kind, multiple, values)| Variable {
            name,
            kind: *kind,
            multiple: *multiple,
            values,
        })
        .collect();
    asked.answer(&sql, &vars).await.map(Some)
}

/// ClickHouse says `customers.id` at the head of a column that another table of
/// the join has too, where the question did not or could not name it.
const NAMED_WITH_ITS_TABLE: [&str; 2] = [
    "a join from an earlier join, and a condition on it",
    "two columns of one name",
];

/// Every server that this run has started, with the shared rows in it. The tests
/// share them, and each has its own connections.
async fn open() -> Outcome<Vec<Asked<'static>>> {
    static FILLED: tokio::sync::Mutex<bool> = tokio::sync::Mutex::const_new(false);
    let started = SERVERS.iter().filter(|s| std::env::var_os(s.url).is_some());
    let started: Vec<_> = started.collect();
    if started.len() < 2 || started[0].name != SERVERS[0].name {
        return Err("no server to compare with the first".into());
    }
    let mut filled = FILLED.lock().await;
    if !*filled {
        let shop = Shop::open().await?;
        for server in &started {
            server.fill(&shop).await?;
        }
        *filled = true;
    }
    started.into_iter().map(Asked::new).collect()
}

#[tokio::test]
async fn every_question_has_the_same_answer_on_every_server() {
    let servers = open().await.unwrap();
    let (first, others) = servers.split_first().unwrap();
    let (mut wrong, mut empty, mut refused) = (Vec::new(), Vec::new(), BTreeSet::new());
    let mut compared = BTreeMap::new();
    let cases = cases().unwrap();
    for case in &cases {
        for picked in picks(case) {
            let wanted = answer(first, case, &picked).await.unwrap().unwrap();
            if wanted.rows.is_empty() {
                empty.push(&case.name);
            }
            for other in others {
                let name = other.server.name;
                let answered = answer(other, case, &picked).await;
                if other.server.too_new.contains(&case.name.as_str()) {
                    // The day it has an answer, the answer is to be compared.
                    let error = answered.expect_err(name).to_string();
                    assert!(error.contains("QueryFailed"), "{error}");
                    continue;
                }
                match answered {
                    Ok(None) => _ = refused.insert((name, case.name.as_str())),
                    Ok(Some(got)) => {
                        *compared.entry(name).or_insert(0) += 1;
                        if let Some(how) = difference(&case.def, &wanted.rows, &got.rows) {
                            wrong.push(format!("{name}, {} with {picked:?}: {how}", case.name));
                        }
                        let (a, b) = (&wanted.columns, &got.columns);
                        let is_alike = other.server.kind != "clickhouse"
                            || !NAMED_WITH_ITS_TABLE.contains(&case.name.as_str());
                        if (a == b) != is_alike {
                            wrong.push(format!("{name}, {}: named {a:?} and {b:?}", case.name));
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
    let mut unsupported = BTreeSet::from([
        ("SQLite", "a standard deviation"),
        (
            "SQLite",
            "a standard deviation of large numbers close to each other",
        ),
    ]);
    unsupported.retain(|(name, _)| compared.contains_key(name));
    assert_eq!(refused, unsupported);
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
        ]
        .map(|day| Some(day.to_owned()));
        assert!(plain(&wanted).iter().any(|row| *row == leap));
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
            // The screens take no notice of the capitals in the name of a type.
            let data_type = column.data_type.to_lowercase();
            assert!(known.contains(&json!(data_type)), "{of}");
        }
    }
}

/// A row added to the table without a server here would reach people untried,
/// and so would one whose server no run starts.
#[test]
fn every_kind_the_builder_writes_for_has_a_server_here() {
    let written: BTreeSet<_> = DIALECTS.iter().map(|(kind, _)| *kind).collect();
    let tried: BTreeSet<_> = SERVERS.iter().map(|server| server.kind).collect();
    assert_eq!(written, tried);
    let runs = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/test-db.sh");
    let runs = std::fs::read_to_string(runs).unwrap();
    for Server { name, url, .. } in &SERVERS {
        assert!(runs.contains(&format!("{url}=")), "{name}");
    }
}
