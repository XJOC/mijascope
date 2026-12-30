//! The rows of `DIALECTS`, and the SQL each of them gives for the shared
//! cases: `sql` in `cases.json` and `cases.more.json` for MySQL, and one
//! `cases.<kind>.json` for every other kind. A kind without that file fails
//! here. The browser's tests read the same files.

mod builder_common;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use bi_store::builder::{BuilderDef, DIALECTS, Dialect, Rule, generate_sql_for};
use builder_common::{col, plain};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Case {
    name: String,
    def: BuilderDef,
    sql: String,
}

/// What one kind of database expects of the shared cases.
#[derive(Deserialize)]
struct Expected {
    /// A computed column is SQL a person wrote, so each kind has its own.
    exprs: HashMap<String, String>,
    /// `null` where the kind refuses the case.
    sql: BTreeMap<String, Option<String>>,
}

/// The file, or its name and what is wrong with it.
fn read<T: serde::de::DeserializeOwned>(name: &str) -> Result<T, String> {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../frontend/src/features/builder");
    let text = std::fs::read_to_string(folder.join(name)).map_err(|e| format!("{name}: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("{name}: {e}"))
}

fn cases() -> Result<Vec<Case>, String> {
    let mut all: Vec<Case> = read("cases.json")?;
    all.extend(read::<Vec<Case>>("cases.more.json")?);
    Ok(all)
}

fn expected(kind: &str) -> Result<Expected, String> {
    if kind != "mysql" {
        return read(&format!("cases.{kind}.json"));
    }
    let own = cases()?.into_iter().map(|c| (c.name, Some(c.sql)));
    Ok(Expected {
        exprs: HashMap::new(),
        sql: own.collect(),
    })
}

fn with_exprs(mut def: BuilderDef, exprs: &HashMap<String, String>) -> BuilderDef {
    for computed in &mut def.computed {
        if let Some(own) = exprs.get(&computed.name) {
            computed.expr.clone_from(own);
        }
    }
    def.source = def.source.map(|s| Box::new(with_exprs(*s, exprs)));
    def
}

#[test]
fn every_kind_writes_the_text_its_cases_expect() {
    let mut wrong = Vec::new();
    for (kind, dialect) in &DIALECTS {
        let expected = expected(kind).unwrap();
        let cases = cases().unwrap();
        let names: BTreeSet<&String> = cases.iter().map(|c| &c.name).collect();
        let written: BTreeSet<&String> = expected.sql.keys().collect();
        assert_eq!(names, written, "{kind}: the cases it expects");
        for case in cases {
            let def = with_exprs(case.def, &expected.exprs);
            let got = match generate_sql_for(dialect, &def) {
                Ok(sql) => Some(sql),
                Err(issue) if issue.rule == Rule::Unsupported => None,
                Err(issue) => panic!("{kind}, {}: {issue}", case.name),
            };
            let want = &expected.sql[&case.name];
            if &got != want {
                wrong.push(format!("{kind}, {}\n{want:?}\n{got:?}", case.name));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n\n"));
}

#[test]
fn the_browser_reads_the_same_rows() {
    let rows: BTreeMap<&str, Dialect> = DIALECTS.into_iter().collect();
    let browser: Value = read("dialects.json").unwrap();
    assert_eq!(
        serde_json::to_value(rows).unwrap(),
        browser,
        "run `just dialects`"
    );
}

/// The marks in a text, in order: `n x` for `{x} - {n}`.
fn marks(text: &str) -> String {
    let found = text.split('{').skip(1).filter_map(|r| r.split_once('}'));
    let found: BTreeSet<&str> = found.map(|(mark, _)| mark).collect();
    found.into_iter().collect::<Vec<_>>().join(" ")
}

/// A mark its field does not fill would leave a hole in the SQL, and a
/// missing one would drop what the person asked for.
#[test]
fn every_text_holds_the_marks_its_field_fills() {
    fn check(kind: &str, group: &str, field: &str, value: &Value) {
        if let Some(units) = value.as_object() {
            for (unit, text) in units {
                check(kind, field, unit, text);
            }
        }
        let Some(text) = value.as_str() else {
            return;
        };
        let allowed: &[&str] = match (group, field) {
            ("back", _) => &["n x", "n3 x"],
            ("this", _) => &[""],
            (_, "quote" | "asc" | "desc" | "unpaired") => &[""],
            (_, "day_after") => &["x", "next"],
            (_, "every") => &["", "x"],
            (_, "like") => &["p x"],
            (_, "bins") => &["w x"],
            (_, "divide" | "discount") => &["a b"],
            _ => &["x"],
        };
        assert!(
            allowed.contains(&marks(text).as_str()),
            "{kind}.{group}.{field}: {text}"
        );
    }
    for (kind, dialect) in DIALECTS {
        for (field, value) in serde_json::to_value(dialect).unwrap().as_object().unwrap() {
            check(kind, "", field, value);
        }
    }
}

/// The browser tells a column's kind from its type name alone, so one name
/// cannot be a number on one database and a date on another.
#[test]
fn a_type_name_means_one_thing_on_every_database() {
    let mut seen: HashMap<String, (&str, &str)> = HashMap::new();
    for (kind, dialect) in DIALECTS {
        let row = serde_json::to_value(dialect).unwrap();
        for (field, meaning) in [
            ("numbers", "number"),
            ("words", "text"),
            ("long_texts", "text"),
            ("dates", "date"),
        ] {
            for name in row[field].as_array().unwrap() {
                let name = name.as_str().unwrap().to_owned();
                assert_eq!(
                    name,
                    name.to_lowercase(),
                    "{kind}: the schema's own spelling"
                );
                let (other, first) = *seen.entry(name.clone()).or_insert((kind, meaning));
                assert_eq!(first, meaning, "{name} on {other} and on {kind}");
            }
        }
    }
}

/// Where and why the kind refuses a definition; `None` when it writes one.
fn refused(kind: &str, value: Value) -> serde_json::Result<Option<(String, Rule)>> {
    let def: BuilderDef = serde_json::from_value(value)?;
    let issue = Dialect::of(kind).and_then(|d| {
        let issue = generate_sql_for(d, &def).err();
        assert_eq!(d.check(&def).err(), issue, "{kind}");
        issue
    });
    Ok(issue.map(|i| (i.path, i.rule)))
}

fn all_but(one: &str) -> impl Iterator<Item = &'static str> {
    let kinds = DIALECTS.iter().map(|(kind, _)| *kind);
    kinds.filter(move |kind| *kind != one)
}

/// `PostgreSQL` cuts a longer name to 63 bytes without an error, and an Arabic
/// letter takes two.
#[test]
fn a_name_postgres_would_cut_is_refused_there_alone() {
    let named = |name: &str| {
        let mut value = plain();
        value["measures"] = json!([{ "fn": "count", "as": name }]);
        value
    };
    let (fits, long) = ("a".repeat(63), "م".repeat(32));
    assert_eq!(refused("postgres", named(&fits)).unwrap(), None);
    let at_name = Some(("measures[0].as".to_owned(), Rule::BadLength));
    assert_eq!(refused("postgres", named(&long)).unwrap(), at_name);
    for kind in all_but("postgres") {
        assert_eq!(refused(kind, named(&long)).unwrap(), None, "{kind}");
    }

    let mut value = plain();
    value["computed"] = json!([{ "name": long, "expr": "1", "type": "number" }]);
    let at_name = Some(("computed[0].name".to_owned(), Rule::BadLength));
    assert_eq!(refused("postgres", value).unwrap(), at_name);

    let mut value = plain();
    value["breakdowns"] = json!([{ "column": col("orders", "id"), "bucket": null, "as": long }]);
    let at_name = Some(("breakdowns[0].as".to_owned(), Rule::BadLength));
    assert_eq!(refused("postgres", value).unwrap(), at_name);
}

#[test]
fn a_function_sqlite_does_not_have_is_refused_at_any_stage() {
    let mut inner = plain();
    inner["measures"] =
        json!([{ "fn": "stddev", "column": col("orders", "total"), "as": "spread" }]);
    let mut outer = plain();
    outer["table"] = json!("step_1");
    outer["source"] = inner.clone();
    let at_fn = |path: &str| Some((path.to_owned(), Rule::Unsupported));
    assert_eq!(
        refused("sqlite", inner.clone()).unwrap(),
        at_fn("measures[0].fn")
    );
    assert_eq!(
        refused("sqlite", outer).unwrap(),
        at_fn("source.measures[0].fn")
    );
    for kind in all_but("sqlite") {
        assert_eq!(refused(kind, inner.clone()).unwrap(), None, "{kind}");
    }
}
