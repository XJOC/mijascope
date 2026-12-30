//! What the tests on Trino and Presto share. `just test-db trino` runs each of
//! them on two versions of Trino and on Presto: MIJHAR_TEST_KIND tells which of
//! the two a server is, and MIJHAR_TEST_URL names its account `reader`.
// Each test file uses a part of this module, so the rest looks unused to it.
#![allow(dead_code)]

use std::time::Duration;

use bi_engine::executor::{Execution, Format, Query, Status, execute};
use bi_engine::limits::{Limits, QueryLimiter};
use bi_engine::source::{Connection, ProjectSource, SourceKind, Sources};
use bi_engine::template::Variable;
use reqwest::Url;
use serde_json::Value;

const URL: &str = "MIJHAR_TEST_URL";

pub fn kind() -> SourceKind {
    SourceKind::from_name(&std::env::var("MIJHAR_TEST_KIND").unwrap()).unwrap()
}

pub fn project(max_rows: u64, max_bytes: usize, timeout: Duration) -> ProjectSource {
    ProjectSource {
        id: 1,
        kind: kind(),
        connection: Connection::EnvUrl(URL.to_owned()),
        db_name: "memory.shop".to_owned(),
        // One query at a time: one that was left and kept its turn would hold
        // up the next.
        max_connections: 1,
        limits: Limits {
            max_rows,
            max_bytes,
        },
        query_timeout: timeout,
    }
}

pub fn roomy() -> ProjectSource {
    project(5000, 1 << 20, Duration::from_secs(20))
}

/// The rows that the account of the server's owner is told, past every check of
/// ours.
pub async fn as_owner(sql: String) -> Vec<Value> {
    let mut url = Url::parse(&std::env::var(URL).unwrap()).unwrap();
    url.set_username("").unwrap();
    url.set_path("/v1/statement");
    let user = match kind() {
        SourceKind::Presto => "x-presto-user",
        _ => "x-trino-user",
    };
    let http = reqwest::Client::new();
    let mut request = http.post(url).body(sql);
    let mut rows = Vec::new();
    loop {
        let answer = request.header(user, "root").send().await.unwrap();
        let answer = answer.error_for_status().unwrap().text().await.unwrap();
        let mut answer: Value = serde_json::from_str(&answer).unwrap();
        assert!(answer["error"].is_null(), "{answer}");
        if let Value::Array(some) = answer["data"].take() {
            rows.extend(some);
        }
        match answer["nextUri"].as_str() {
            Some(next) => request = http.get(next),
            None => return rows,
        }
    }
}

pub async fn run_in(
    sources: &Sources,
    project: &ProjectSource,
    sql: &str,
    vars: &[Variable<'_>],
    format: Format,
) -> Execution {
    let query = Query { sql, vars, format };
    execute(sources, &QueryLimiter::new(4), project, &query).await
}

pub async fn run(sql: &str) -> Execution {
    run_in(&Sources::new(), &roomy(), sql, &[], Format::Json).await
}

pub fn body(execution: &Execution) -> String {
    let bytes = execution
        .output
        .as_ref()
        .map(|output| output.chunks.concat())
        .unwrap_or_default();
    String::from_utf8_lossy(&bytes).into_owned()
}

/// The rows of a whole answer.
pub fn rows(execution: &Execution) -> Value {
    assert_eq!(execution.status, Status::Ok, "{:?}", execution.error);
    // Null on a body that is not JSON, so the caller's assertion reports it.
    let mut answer: Value = serde_json::from_str(&body(execution)).unwrap_or(Value::Null);
    answer["rows"].take()
}
