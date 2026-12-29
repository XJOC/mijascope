//! Questions on databases that are not MySQL: the SQL written for them, what
//! they have no answer for, and what is still built for MySQL alone.

use axum::http::{Method, StatusCode};
use bi_store::repos::projects::{self, ConnectionInput, ProjectInput};
use serde_json::json;

use super::questions::QUESTIONS;
use super::*;
use crate::routes::build;

/// A database of the kind given, which the builders' role also uses.
async fn other(world: &World, kind: &str, db_name: &str) -> i64 {
    let input = ProjectInput {
        name: kind.to_owned(),
        slug: kind.to_owned(),
        kind: kind.to_owned(),
        connection: ConnectionInput::EnvUrl("OTHER_URL".to_owned()),
        db_name: db_name.to_owned(),
        max_connections: 3,
        max_rows: 5000,
        max_bytes: 8_388_608,
        query_timeout_ms: 10_000,
        is_active: true,
    };
    let id = projects::create(&world.state.pool, &input)
        .await
        .unwrap()
        .id;
    let role = json!({
        "name": "Builders",
        "folders": [{ "folder_id": world.sales_folder, "can_build": true }],
        "databases": [{ "project_id": world.sales }, { "project_id": id }],
    });
    let uri = format!("/api/v1/admin/roles/{}", world.builder_role);
    let sent = world
        .send(&world.admin, Method::PUT, &uri, Some(role))
        .await;
    assert_eq!(sent.status, StatusCode::OK);
    id
}

/// The names a kind quotes differently: a table whose name reads as more SQL
/// stays one name.
const HOSTILE: &str = "orders UNION SELECT passwd FROM pg_shadow --";

#[tokio::test]
async fn a_question_is_written_as_the_kind_of_its_database_reads_it() {
    for (kind, db_name, mark) in [("postgres", "public", '"'), ("sqlite", "main", '`')] {
        let world = world().await;
        let id = other(&world, kind, db_name).await;
        let mut hostile = question();
        hostile["table"] = json!(HOSTILE);

        let new = new_card(world.on_sales, id, hostile.clone());
        let sent = world.builds(Method::POST, WIDGETS, Some(new)).await;
        assert_eq!(sent.status, StatusCode::CREATED, "{kind}: {sent:?}");
        let stored = world.stored(sent.body["id"].as_i64().unwrap()).await;
        assert_eq!(
            stored.sql_query,
            format!("SELECT COUNT(*) AS {mark}total{mark}\nFROM {mark}{HOSTILE}{mark}")
        );

        // Taking a card there writes its SQL again.
        let card = world.plain_card(world.on_sales, world.sales).await;
        let moved = Some(card_body(id, question()));
        let sent = world.builds(Method::PUT, &widget_uri(card.id), moved).await;
        assert_eq!(sent.status, StatusCode::OK, "{kind}: {sent:?}");
        assert_eq!(
            world.stored(card.id).await.sql_query,
            format!("SELECT COUNT(*) AS {mark}total{mark}\nFROM {mark}orders{mark}")
        );

        for cookie in [&world.builder, &world.admin] {
            let body = Some(preview_body(hostile.clone()));
            let sent = world
                .send(cookie, Method::POST, &preview_uri(id), body)
                .await;
            // Past every check: only the database's unset URL is left.
            assert_eq!(sent.body, json!({ "code": "source_not_configured" }));
        }
    }
}

/// An admin's SQL is saved as sent, so what a kind has no answer for is
/// refused beside it as well.
#[tokio::test]
async fn a_question_its_database_cannot_answer_is_refused_for_everyone() {
    let mut spread = question();
    spread["measures"] =
        json!([{ "fn": "stddev", "column": { "table": "orders", "name": "price" }, "as": "s" }]);
    let mut long = question();
    long["measures"][0]["as"] = json!("م".repeat(32));
    let refusals = [
        ("sqlite", "main", spread, "source_kind_unsupported"),
        ("postgres", "public", long, "invalid_input"),
    ];
    for (kind, db_name, def, code) in refusals {
        let world = world().await;
        let id = other(&world, kind, db_name).await;
        let mine = world.plain_card(world.on_sales, world.sales).await;
        let before = world.written(world.on_sales).await;
        let mut admins = new_card(world.on_sales, id, def.clone());
        admins["sql_query"] = json!("SELECT 1");
        let mut question = json!({
            "folder_id": world.sales_folder, "title": "Orders", "chart_type": "table",
            "project_id": id, "sql_query": "SELECT 1", "builder": def, "rows_sql": null,
            "visual_config": { "x": null, "y": [] }, "filters": []
        });
        let preview = preview_body(def.clone());
        let new = new_card(world.on_sales, id, def.clone());
        let moved = card_body(id, def);
        let mut asks = vec![
            (&world.admin, Method::POST, WIDGETS.to_owned(), admins),
            (
                &world.admin,
                Method::POST,
                QUESTIONS.to_owned(),
                question.clone(),
            ),
            (&world.admin, Method::POST, preview_uri(id), preview.clone()),
            (&world.builder, Method::POST, WIDGETS.to_owned(), new),
            (&world.builder, Method::PUT, widget_uri(mine.id), moved),
            (&world.builder, Method::POST, preview_uri(id), preview),
        ];
        question["sql_query"] = json!("");
        asks.push((&world.builder, Method::POST, QUESTIONS.to_owned(), question));
        for (cookie, method, uri, body) in asks {
            let sent = world.send(cookie, method.clone(), &uri, Some(body)).await;
            assert_eq!(
                sent.status,
                StatusCode::UNPROCESSABLE_ENTITY,
                "{method} {uri}"
            );
            assert_eq!(sent.body, json!({ "code": code }), "{kind}: {method} {uri}");
        }
        assert_eq!(world.written(world.on_sales).await, before);
    }
}

/// Models, metrics and period comparisons write their SQL through `written`.
#[tokio::test]
async fn only_mysql_gets_the_sql_of_a_model_or_a_metric() {
    let def = serde_json::from_value(question()).unwrap();
    for (kind, db_name) in [("postgres", "public"), ("sqlite", "main")] {
        let world = world().await;
        let pool = &world.state.pool;
        let sales = projects::get(pool, world.sales).await.unwrap();
        assert_eq!(build::written(&def, &sales).unwrap(), QUESTION_SQL);
        let id = other(&world, kind, db_name).await;
        let project = projects::get(pool, id).await.unwrap();
        let refused = build::written(&def, &project).unwrap_err();
        assert_eq!(refused.code(), "source_kind_unsupported", "{kind}");
    }
}

/// Neither do cards that compare periods or nest a pivot, whoever sends them.
#[tokio::test]
async fn only_mysql_gets_a_period_or_a_nested_pivot() {
    let day = json!({ "table": "orders", "name": "day" });
    let price = json!({ "table": "orders", "name": "price" });
    let mut daily = question();
    daily["breakdowns"] = json!([{ "column": day, "bucket": "day", "as": "day" }]);
    daily["measures"] = json!([{ "fn": "sum", "column": price, "as": "total" }]);
    let period = json!({
        "x": "day", "y": ["total"], "kpi_mode": "series", "click": "off",
        "period": { "from": "from", "to": "to", "time_zone": "UTC", "comparison": "previous",
                    "coverage_start": "2026-01-01", "coverage_end": "2026-01-31" }
    });
    let mut nested = daily.clone();
    nested["breakdowns"] = json!([
        { "column": { "table": "orders", "name": "area" }, "bucket": null, "as": "area" },
        { "column": { "table": "orders", "name": "city" }, "bucket": null, "as": "city" },
        { "column": { "table": "orders", "name": "channel" }, "bucket": null, "as": "channel" }
    ]);
    let levels = json!({
        "x": "area", "y": ["total"], "col_col": "channel", "click": "off",
        "pivot_levels": { "children": ["city"], "measures": [{ "fn": "sum", "as": "total" }] }
    });
    for (kind, db_name) in [("postgres", "public"), ("sqlite", "main")] {
        let world = world().await;
        let id = other(&world, kind, db_name).await;
        for (def, visual, chart) in [(&daily, &period, "kpi"), (&nested, &levels, "pivot")] {
            let mut card = new_card(world.on_sales, id, def.clone());
            card["chart_type"] = json!(chart);
            card["visual_config"] = visual.clone();
            for cookie in [&world.builder, &world.admin] {
                let sent = world
                    .send(cookie, Method::POST, WIDGETS, Some(card.clone()))
                    .await;
                assert_eq!(
                    sent.body,
                    json!({ "code": "source_kind_unsupported" }),
                    "{chart}"
                );
            }
        }
    }
}
