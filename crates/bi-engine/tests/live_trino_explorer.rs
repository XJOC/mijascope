//! The table explorer against a real Trino or Presto server.
#![cfg(feature = "live-trino")]

#[cfg(test)]
mod trino_support;

use std::sync::Arc;

use bi_engine::EngineError;
use bi_engine::executor::{Execution, Status};
use bi_engine::explorer::{
    Catalog, Column, Filter, Page, PageRequest, Search, Sort, SortDirection, TableQuery, browse,
    export, schema,
};
use bi_engine::limits::QueryLimiter;
use bi_engine::source::{SourceKind, Sources};
use serde_json::{Value, json};
use trino_support::{body, kind, roomy, rows};

async fn catalog() -> Result<Arc<Catalog>, EngineError> {
    schema(&Sources::new(), &QueryLimiter::new(4), &roomy()).await
}

#[tokio::test]
async fn the_catalog_lists_what_the_account_may_read_in_the_schema_only() {
    let catalog = catalog().await.unwrap();
    let names: Vec<&str> = catalog.tables.iter().map(|t| t.name.as_str()).collect();
    let mut expected = vec![
        "customer_orders",
        "customers",
        "hidden",
        "marks",
        "numbers",
        "odd\"name",
        "orders",
        "staff",
        "types",
        "مبيعات",
    ];
    // Presto lets every account read here.
    if kind() == SourceKind::Trino {
        expected.retain(|name| *name != "hidden");
    }
    assert_eq!(names, expected);
    for (name, view) in [("customer_orders", true), ("orders", false)] {
        let table = catalog.table(name).unwrap();
        assert_eq!((table.view, table.approx_rows), (view, None), "{name}");
        assert!(table.relations.is_empty(), "{name}");
    }
    assert!(catalog.table("Orders").is_none());
}

#[tokio::test]
async fn columns_keep_their_order_and_type() {
    let catalog = catalog().await.unwrap();
    let column = |&(name, data_type): &(&str, &str)| Column {
        name: name.to_owned(),
        data_type: data_type.to_owned(),
        nullable: true,
        primary_key: false,
    };
    let staff = [
        ("id", "integer"),
        ("name", "varchar"),
        ("salary", "integer"),
    ];
    // The column that the reader may not select is left out.
    let let_in = if kind() == SourceKind::Trino { 2 } else { 3 };
    for (name, columns) in [
        (
            "orders",
            &[
                ("id", "integer"),
                ("customer_id", "integer"),
                ("note", "varchar"),
            ][..],
        ),
        ("staff", &staff[..let_in]),
        (
            "مبيعات",
            &[
                ("amount", "integer"),
                ("المدينة", "varchar"),
                ("day of sale", "date"),
            ],
        ),
    ] {
        let columns: Vec<Column> = columns.iter().map(column).collect();
        assert_eq!(catalog.table(name).unwrap().columns, columns, "{name}");
    }
}

/// Without its size and what it is made of, whichever way the server writes them.
#[tokio::test]
async fn a_type_is_listed_by_its_name_alone() {
    let catalog = catalog().await.unwrap();
    let types = &catalog.table("types").unwrap().columns;
    let types = types.iter().map(|column| column.data_type.as_str());
    let types: Vec<&str> = types.filter(|name| !name.starts_with("interval")).collect();
    assert_eq!(
        types,
        [
            "integer",
            "tinyint",
            "smallint",
            "integer",
            "bigint",
            "decimal",
            "decimal",
            "real",
            "double",
            "boolean",
            "varchar",
            "varchar",
            "char",
            "varbinary",
            "json",
            "date",
            "time",
            "timestamp",
            "timestamp with time zone",
            "timestamp with time zone",
            "uuid",
            "ipaddress",
            "array",
            "map",
            "row",
        ]
    );
}

fn table(name: &str) -> TableQuery<'_> {
    TableQuery {
        table: name,
        sort: None,
        search: None,
        filter: None,
    }
}

fn sorted_by<'a>(name: &'a str, column: &'a str, direction: SortDirection) -> TableQuery<'a> {
    TableQuery {
        sort: Some(Sort { column, direction }),
        ..table(name)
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

/// In the order of their numbers, since nobody asked the server for one.
async fn ids_of(query: &TableQuery<'_>) -> Vec<Value> {
    let page = page_of(&Sources::new(), query, 1, 50).await;
    let mut ids = first_column(&page.execution);
    ids.sort_by_key(Value::as_i64);
    ids
}

#[tokio::test]
async fn consecutive_pages_do_not_repeat_rows() {
    let sources = Sources::new();
    let orders = sorted_by("orders", "id", SortDirection::Asc);
    for (number, ids, has_next) in [(1, 1..31, true), (2, 31..61, true), (4, 91..101, false)] {
        let page = page_of(&sources, &orders, number, 30).await;
        assert_eq!(first_column(&page.execution), ids.collect::<Vec<_>>());
        assert_eq!(page.has_next, has_next, "page {number}");
    }
    let past = page_of(&sources, &orders, 5, 30).await;
    assert!(first_column(&past.execution).is_empty() && !past.has_next);

    let newest = sorted_by("orders", "id", SortDirection::Desc);
    let page = page_of(&sources, &newest, 1, 3).await;
    assert_eq!(first_column(&page.execution), [100, 99, 98]);
}

/// A page offers to sort by each column. The server has no order for a document
/// or a map, and says so.
#[tokio::test]
async fn a_table_is_sorted_by_every_type_that_has_an_order() {
    let catalog = catalog().await.unwrap();
    for column in &catalog.table("types").unwrap().columns {
        let has_order = !["json", "map"].contains(&column.data_type.as_str());
        let query = sorted_by("types", &column.name, SortDirection::Asc);
        let page = page_of(&Sources::new(), &query, 1, 50).await;
        let status = page.execution.status;
        assert_eq!(status == Status::Ok, has_order, "{}", column.data_type);
    }
}

#[tokio::test]
async fn views_odd_names_and_a_table_let_in_part_are_browsed() {
    let sources = Sources::new();
    assert_eq!(ids_of(&table("odd\"name")).await, [1, 2]);
    assert_eq!(ids_of(&table("مبيعات")).await, [1, 2, 3]);
    let view = page_of(&sources, &table("customer_orders"), 1, 50).await;
    assert_eq!(first_column(&view.execution).len(), 10);
    let staff = page_of(&sources, &table("staff"), 1, 50).await;
    let let_in = match kind() {
        SourceKind::Trino => json!([[1, "سارة"]]),
        _ => json!([[1, "سارة", 9000]]),
    };
    assert_eq!(rows(&staff.execution), let_in);

    for unknown in ["secret", "Orders"] {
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
        ("مبيعات", "المدينة", "أ", vec![1, 2]),
        ("marks", "yes", "TRU", vec![1, 4, 5]),
        ("marks", "code", "AB", vec![1, 2]),
        ("marks", "price", "47.1", vec![1, 3]),
        ("marks", "price", "47.10", vec![1]),
        ("marks", "d", "131072", vec![1, 2]),
        ("marks", "day", "2024-05", vec![1, 2, 4]),
        ("marks", "moment", "07:08:09.05", vec![4]),
        ("marks", "zoned", "riyadh", vec![4]),
        ("marks", "address", "2001:", vec![3]),
        ("marks", "list", "b\\\"c", vec![1, 5]),
        ("marks", "dict", "\"j\"", vec![5]),
        ("marks", "doc", "PAID", vec![3]),
        // The other row has no value, and is not one that holds `null`.
        ("types", "c_dec", "6.78", vec![1]),
        ("types", "c_dec", "null", vec![]),
        ("types", "c_bytes", "ap8q", vec![1]),
        ("types", "c_uuid", "a0eebc", vec![1]),
        ("types", "c_row", "\"y\":\"a\"", vec![1]),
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
        ("marks", "code", "abc", vec![2]),
        // The blanks that fill the column are not in the text.
        ("marks", "code", "ab", vec![1]),
        ("marks", "day", "2024-05-06", vec![1, 4]),
        ("marks", "d", "80", vec![5]),
        ("marks", "moment", "2024-05-06T07:08:09.500", vec![1]),
        ("marks", "f", "131072.02", vec![3]),
    ] {
        let mut query = table(name);
        query.filter = Some(Filter { column, value });
        assert_eq!(ids_of(&query).await, ids, "{column} is {value}");
    }
}

#[tokio::test]
async fn an_export_is_cut_at_max_rows_and_takes_the_same_search() {
    let (sources, limiter) = (Sources::new(), QueryLimiter::new(4));
    let orders = sorted_by("orders", "id", SortDirection::Asc);
    let mut small = roomy();
    small.limits.max_rows = 25;
    let cut = export(&sources, &limiter, &small, &orders).await;
    assert_eq!(cut.status, Status::Truncated, "{:?}", cut.error);
    assert_eq!(cut.rows, 25);
    let csv = body(&cut);
    assert!(csv.starts_with("\u{feff}id,customer_id,note\r\n1,2,order 1\r\n"));
    assert!(csv.ends_with("25,6,50% off\r\n"), "{csv}");

    let found = TableQuery {
        search: Some(Search {
            column: "note",
            text: "%",
        }),
        ..orders
    };
    let whole = export(&sources, &limiter, &roomy(), &found).await;
    assert_eq!(whole.status, Status::Ok, "{:?}", whole.error);
    assert_eq!(
        body(&whole),
        "\u{feff}id,customer_id,note\r\n\
         25,6,50% off\r\n50,1,50% off\r\n75,6,50% off\r\n100,1,50% off\r\n"
    );
}
