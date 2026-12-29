//! What the ClickHouse tests share. `just test-db` runs each of them on three
//! versions of the server, with MIJHAR_TEST_URL naming the `reader` account of
//! one and database `shop` in it.
// Each test file uses a part of this module, so the rest looks unused to it.
#![allow(dead_code)]

use std::time::Duration;

use bi_engine::executor::{Execution, Format, Query, Status, execute};
use bi_engine::limits::{Limits, QueryLimiter};
use bi_engine::source::{Connection, Password, ProjectSource, SourceKind, Sources};
use bi_engine::template::Variable;
use reqwest::Url;
use serde_json::Value;

const URL: &str = "MIJHAR_TEST_URL";

pub fn project(max_rows: u64, max_bytes: usize, timeout: Duration) -> ProjectSource {
    ProjectSource {
        id: 1,
        kind: SourceKind::ClickHouse,
        connection: Connection::EnvUrl(URL.to_owned()),
        db_name: "shop".to_owned(),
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
    project(5000, 1 << 20, Duration::from_secs(10))
}

fn url() -> Url {
    Url::parse(&std::env::var(URL).unwrap()).unwrap()
}

/// The same server as the fields on the screen reach it, for the account that
/// has its name for a password too.
pub fn as_account(user: &str, password: &str) -> ProjectSource {
    let url = url();
    ProjectSource {
        connection: Connection::Fields {
            host: url.host_str().unwrap().to_owned(),
            port: url.port().unwrap(),
            user: user.to_owned(),
            password: Some(Password::new(password.to_owned())),
        },
        ..roomy()
    }
}

/// What the account of the server's owner is told, past every check of ours.
pub async fn as_owner(sql: String) -> String {
    let mut url = url();
    url.set_username("root").unwrap();
    url.set_password(Some("root")).unwrap();
    let request = reqwest::Client::new().post(url).body(sql);
    let answer = request.send().await.unwrap().error_for_status().unwrap();
    answer.text().await.unwrap().trim().to_owned()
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
