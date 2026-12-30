//! A saved password goes only to the address it was entered for: a new host,
//! port or user needs the password typed again (plan 2.27). On Trino and Presto
//! it goes over TLS alone, and elsewhere the user's name is enough (plan 2.40).

use axum::http::{Method, StatusCode};
use bi_store::models::Project;
use bi_store::repos::projects;
use serde_json::{Value, json};

use super::project_connection_tests::{URI, admin, body, error, saved, send};
use crate::state::AppState;
use crate::test_support::{self, SECRET_KEY};

/// A project saved with the password "pw" at 127.0.0.1:1 as reader.
async fn project_with_password(state: &AppState, cookie: &str) -> (String, Project) {
    let sent = send(
        state,
        cookie,
        Method::POST,
        URI,
        Some(body("sales", json!("pw"))),
    )
    .await;
    let id = sent.body["id"].as_i64().unwrap();
    (format!("{URI}/{id}"), saved(state, id).await)
}

#[tokio::test]
async fn a_new_address_without_a_new_password_is_refused_and_changes_nothing() {
    let (_dir, state) = test_support::state_with_key(SECRET_KEY).await.unwrap();
    let cookie = admin(&state).await;
    let (uri, before) = project_with_password(&state, &cookie).await;

    for (field, value) in [
        ("host", json!("db.example.com")),
        ("port", json!(2)),
        ("user", json!("other")),
    ] {
        let mut changed = body("sales", Value::Null);
        changed["connection"][field] = value;
        let sent = send(&state, &cookie, Method::PUT, &uri, Some(changed)).await;
        error(&sent, StatusCode::UNPROCESSABLE_ENTITY, "invalid_input");
        assert_eq!(saved(&state, before.id).await, before, "{field}");
    }
}

#[tokio::test]
async fn a_new_address_with_a_new_password_is_saved() {
    let (_dir, state) = test_support::state_with_key(SECRET_KEY).await.unwrap();
    let cookie = admin(&state).await;
    let (uri, before) = project_with_password(&state, &cookie).await;

    let mut changed = body("sales", json!("new-pw"));
    changed["connection"]["host"] = json!("db.example.com");
    let sent = send(&state, &cookie, Method::PUT, &uri, Some(changed)).await;
    assert_eq!(sent.status, StatusCode::OK);
    let after = saved(&state, before.id).await;
    assert_eq!(after.db_host.as_deref(), Some("db.example.com"));
    assert_ne!(after.db_password_enc, before.db_password_enc);
}

#[tokio::test]
async fn a_new_address_is_free_when_no_password_is_stored() {
    let (_dir, state) = test_support::state_with_key(SECRET_KEY).await.unwrap();
    let cookie = admin(&state).await;
    let sent = send(
        &state,
        &cookie,
        Method::POST,
        URI,
        Some(body("sales", Value::Null)),
    )
    .await;
    let uri = format!("{URI}/{}", sent.body["id"]);

    let mut changed = body("sales", Value::Null);
    changed["connection"]["host"] = json!("db.example.com");
    let sent = send(&state, &cookie, Method::PUT, &uri, Some(changed)).await;
    assert_eq!(sent.status, StatusCode::OK);
}

fn trino_body(kind: &str, port: u16, password: Value) -> Value {
    let mut body = body("sales", password);
    body["kind"] = json!(kind);
    body["db_name"] = json!("hive.sales");
    body["connection"]["port"] = json!(port);
    body
}

#[tokio::test]
async fn a_port_without_tls_takes_a_name_alone_on_trino_and_presto() {
    for kind in ["trino", "presto"] {
        let (_dir, state) = test_support::state_with_key(SECRET_KEY).await.unwrap();
        let cookie = admin(&state).await;
        let plain = trino_body(kind, 8080, json!("pw"));
        let sent = send(&state, &cookie, Method::POST, URI, Some(plain)).await;
        error(&sent, StatusCode::UNPROCESSABLE_ENTITY, "invalid_input");
        assert!(projects::list(&state.pool).await.unwrap().is_empty());

        let over_tls = trino_body(kind, 8443, json!("pw"));
        let sent = send(&state, &cookie, Method::POST, URI, Some(over_tls)).await;
        assert_eq!(sent.status, StatusCode::CREATED);
        assert_eq!(sent.body["connection"]["has_password"], json!(true));
        let id = sent.body["id"].as_i64().unwrap();
        let uri = format!("{URI}/{id}");

        // Another port with TLS is another address.
        let moved = trino_body(kind, 443, Value::Null);
        let sent = send(&state, &cookie, Method::PUT, &uri, Some(moved)).await;
        error(&sent, StatusCode::UNPROCESSABLE_ENTITY, "invalid_input");

        for port in [8080, 8443] {
            let name_alone = trino_body(kind, port, Value::Null);
            let sent = send(&state, &cookie, Method::PUT, &uri, Some(name_alone)).await;
            assert_eq!(sent.status, StatusCode::OK, "{port}");
            assert_eq!(sent.body["connection"]["has_password"], json!(false));
            assert_eq!(saved(&state, id).await.db_password_enc, None);
        }
    }
}

#[tokio::test]
async fn a_password_does_not_follow_a_project_to_a_kind_that_would_show_it() {
    let (_dir, state) = test_support::state_with_key(SECRET_KEY).await.unwrap();
    let cookie = admin(&state).await;
    let (uri, before) = project_with_password(&state, &cookie).await;
    // The host, the port and the user are the same.
    let changed = trino_body("presto", 1, Value::Null);
    let sent = send(&state, &cookie, Method::PUT, &uri, Some(changed)).await;
    assert_eq!(sent.status, StatusCode::OK);
    assert_eq!(saved(&state, before.id).await.db_password_enc, None);
}

#[tokio::test]
async fn trino_and_presto_need_names_that_their_headers_hold() {
    let (_dir, state) = test_support::state_with_key(SECRET_KEY).await.unwrap();
    let cookie = admin(&state).await;
    for (db_name, user) in [
        ("sales", "reader"),
        ("hive.", "reader"),
        ("hive.مبيعات", "reader"),
        ("hive.sales", "قارئ"),
    ] {
        let mut wrong = trino_body("trino", 8080, Value::Null);
        wrong["db_name"] = json!(db_name);
        wrong["connection"]["user"] = json!(user);
        let sent = send(&state, &cookie, Method::POST, URI, Some(wrong)).await;
        error(&sent, StatusCode::UNPROCESSABLE_ENTITY, "invalid_input");
        assert!(
            projects::list(&state.pool).await.unwrap().is_empty(),
            "{db_name} {user}"
        );
    }
}
