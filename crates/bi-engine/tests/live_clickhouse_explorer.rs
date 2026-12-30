//! The table explorer against a real ClickHouse server.
#![cfg(feature = "live-clickhouse")]

#[cfg(test)]
mod clickhouse_support;

use std::sync::Arc;

use bi_engine::EngineError;
use bi_engine::executor::{Execution, Status};
use bi_engine::explorer::{
    Catalog, Column, Filter, Page, PageRequest, Search, Sort, SortDirection, TableQuery, browse,
    export, schema,
};
use bi_engine::limits::QueryLimiter;
use bi_engine::source::Sources;
use clickhouse_support::{body, roomy, rows};
use serde_json::{Value, json};

async fn catalog() -> Result<Arc<Catalog>, EngineError> {
    schema(&Sources::new(), &QueryLimiter::new(4), &roomy()).await
}

#[tokio::test]
async fn the_catalog_lists_what_the_account_may_read_in_the_database_only() {
    let catalog = catalog().await.unwrap();
    let names: Vec<&str> = catalog.tables.iter().map(|t| t.name.as_str()).collect();
    // Neither `hidden`, which the reader may not select, nor the table that a
    // materialized view keeps its rows in.
    assert_eq!(
        names,
        [
            "asked_with",
            "customer_orders",
            "customers",
            "kept_orders",
            "marks",
            "numbers",
            "odd\"name",
            "orders",
            "staff",
            "types",
            "versions",
            "مبيعات",
        ]
    );
    for (name, view, rows) in [
        ("customer_orders", true, None),
        ("kept_orders", true, None),
        ("orders", false, Some(100)),
    ] {
        let table = catalog.table(name).unwrap();
        assert_eq!((table.view, table.approx_rows), (view, rows), "{name}");
        assert!(table.relations.is_empty(), "{name}");
    }
    assert!(catalog.table("Orders").is_none());
}

#[tokio::test]
async fn columns_keep_their_order_and_type() {
    let catalog = catalog().await.unwrap();
    let column = |name: &str, data_type: &str, nullable| Column {
        name: name.to_owned(),
        data_type: data_type.to_owned(),
        nullable,
        primary_key: false,
    };
    for (name, columns) in [
        (
            "orders",
            vec![
                column("id", "Int32", false),
                column("customer_id", "Int32", false),
                column("note", "String", true),
            ],
        ),
        // The column that the reader may not select is left out.
        (
            "staff",
            vec![
                column("id", "Int32", false),
                column("name", "String", false),
            ],
        ),
        (
            "مبيعات",
            vec![
                column("amount", "Int32", false),
                column("المدينة", "String", false),
                column("day of sale", "Date", false),
            ],
        ),
    ] {
        assert_eq!(catalog.table(name).unwrap().columns, columns, "{name}");
    }
}

fn table(name: &str) -> TableQuery<'_> {
    TableQuery {
        table: name,
        sort: None,
        search: None,
        filter: None,
    }
}

async fn page_of(sources: &Sources, query: &TableQuery<'_>, number: u64, size: u64) -> Page {
    let page = PageRequest { number, size };
    browse(sources, &QueryLimiter::new(4), &roomy(), query, page).await
}

/// The first column of every row of a page.
fn first_column(execution: &Execution) -> Vec<Value> {
    let rows = rows(execution);
    let rows = rows.as_array().map(Vec::as_slice).unwrap_or_default();
    rows.iter().map(|row| row[0].clone()).collect()
}

async fn ids_of(query: &TableQuery<'_>) -> Vec<Value> {
    first_column(&page_of(&Sources::new(), query, 1, 50).await.execution)
}

#[tokio::test]
async fn consecutive_pages_do_not_repeat_rows() {
    let sources = Sources::new();
    let orders = table("orders");
    for (number, ids, has_next) in [(1, 1..31, true), (2, 31..61, true), (4, 91..101, false)] {
        let page = page_of(&sources, &orders, number, 30).await;
        assert_eq!(first_column(&page.execution), ids.collect::<Vec<_>>());
        assert_eq!(page.has_next, has_next, "page {number}");
    }
    let past = page_of(&sources, &orders, 5, 30).await;
    assert!(first_column(&past.execution).is_empty() && !past.has_next);

    let mut newest = table("orders");
    newest.sort = Some(Sort {
        column: "id",
        direction: SortDirection::Desc,
    });
    let page = page_of(&sources, &newest, 1, 3).await;
    assert_eq!(first_column(&page.execution), [100, 99, 98]);
}

/// Nobody asked for an order, so a page follows the one the rows are kept in.
/// It ends before the part of the key that is worked out from a column.
#[tokio::test]
async fn a_table_is_read_in_the_order_it_is_kept_in() {
    assert_eq!(ids_of(&table("مبيعات")).await, [1, 2, 3]);
}

#[tokio::test]
async fn views_odd_names_and_a_table_let_in_part_are_browsed() {
    let sources = Sources::new();
    let odd = page_of(&sources, &table("odd\"name"), 1, 50).await;
    assert_eq!(first_column(&odd.execution), [1, 2]);
    let view = page_of(&sources, &table("customer_orders"), 1, 50).await;
    assert_eq!(first_column(&view.execution).len(), 10);
    let kept = page_of(&sources, &table("kept_orders"), 1, 50).await;
    assert_eq!(rows(&kept.execution), json!([]));
    let staff = page_of(&sources, &table("staff"), 1, 50).await;
    assert_eq!(rows(&staff.execution), json!([[1, "سارة"]]));

    for unknown in ["secret", "hidden", "Orders"] {
        let page = page_of(&sources, &table(unknown), 1, 50).await;
        let error = Some(EngineError::ExplorerUnknownTable);
        assert_eq!(page.execution.error, error, "{unknown}");
    }
}

#[tokio::test]
async fn a_search_reads_any_column_as_text_and_every_sign_as_itself() {
    for (name, column, text, ids) in [
        ("orders", "note", "%", vec![25, 50, 75, 100]),
        ("orders", "note", "_", vec![20, 40, 60, 80]),
        ("orders", "note", "OFF", vec![25, 50, 75, 100]),
        ("orders", "id", "10", vec![10, 100]),
        ("customers", "name", "عميل 1", vec![1, 10]),
        ("marks", "mood", "TRU", vec![1]),
        ("marks", "code", "AB", vec![1, 2]),
        ("marks", "kind", "x", vec![1, 2]),
        ("marks", "price", "47.1", vec![1, 3]),
        ("marks", "price", "47.10", vec![1]),
        ("marks", "money", "100.0000", vec![4]),
        // The other row has no value, and is not one that holds `null`.
        ("types", "c_dec", "6.78", vec![1]),
        ("types", "c_dec", "null", vec![]),
        ("marks", "day", "2024-05", vec![1, 2, 4]),
        ("marks", "list", "b\"c", vec![1, 5]),
    ] {
        let mut query = table(name);
        query.search = Some(Search { column, text });
        assert_eq!(ids_of(&query).await, ids, "{column} holds {text}");
    }
}

#[tokio::test]
async fn a_filter_finds_the_rows_that_hold_the_value() {
    for (name, column, value, ids) in [
        (
            "orders",
            "customer_id",
            "3",
            vec![2, 12, 22, 32, 42, 52, 62, 72, 82, 92],
        ),
        ("customers", "id", "3", vec![3]),
        ("marks", "mood", "1", vec![2, 4, 5]),
        ("marks", "code", "ab", vec![1]),
        ("marks", "day", "2024-05-06", vec![1, 4]),
    ] {
        let mut query = table(name);
        query.filter = Some(Filter { column, value });
        assert_eq!(ids_of(&query).await, ids, "{column} is {value}");
    }
}

#[tokio::test]
async fn an_export_is_cut_at_max_rows_and_takes_the_same_search() {
    let (sources, limiter) = (Sources::new(), QueryLimiter::new(4));
    let mut small = roomy();
    small.limits.max_rows = 25;
    let cut = export(&sources, &limiter, &small, &table("orders")).await;
    assert_eq!(cut.status, Status::Truncated, "{:?}", cut.error);
    assert_eq!(cut.rows, 25);
    let csv = body(&cut);
    assert!(csv.starts_with("\u{feff}id,customer_id,note\r\n1,2,order 1\r\n"));
    assert!(csv.ends_with("25,6,50% off\r\n"), "{csv}");

    let mut found = table("orders");
    found.search = Some(Search {
        column: "note",
        text: "%",
    });
    let whole = export(&sources, &limiter, &roomy(), &found).await;
    assert_eq!(whole.status, Status::Ok, "{:?}", whole.error);
    assert_eq!(
        body(&whole),
        "\u{feff}id,customer_id,note\r\n\
         25,6,50% off\r\n50,1,50% off\r\n75,6,50% off\r\n100,1,50% off\r\n"
    );
}
