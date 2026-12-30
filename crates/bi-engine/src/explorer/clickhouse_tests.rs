//! The pages of a ClickHouse table.

use super::*;
use crate::source::SourceKind::ClickHouse;

fn catalog() -> Catalog {
    let column = |name: &str| Column {
        name: name.to_owned(),
        data_type: if name == "price" { "Decimal" } else { "String" }.to_owned(),
        nullable: false,
        primary_key: false,
    };
    let table = |name: &str, columns: &[&str], sorted_by: &[&str]| Table {
        name: name.to_owned(),
        view: false,
        approx_rows: None,
        sorted_by: sorted_by.iter().map(|&name| name.to_owned()).collect(),
        columns: columns.iter().map(|name| column(name)).collect(),
        relations: Vec::new(),
    };
    Catalog::new(vec![
        table("events", &["day", "city", "note"], &["city", "day"]),
        table("log", &["المدينة", "a`b\\c"], &[]),
        table("goods", &["price"], &[]),
    ])
}

fn query(table: &str) -> TableQuery<'_> {
    TableQuery {
        table,
        sort: None,
        search: None,
        filter: None,
    }
}

fn page(query: &TableQuery<'_>) -> Rendered {
    let first = PageRequest {
        number: 1,
        size: 50,
    };
    page_sql(&catalog(), query, first, ClickHouse).unwrap()
}

fn text(value: &str) -> BindValue {
    BindValue::Text(value.to_owned())
}

#[test]
fn a_page_names_its_columns_and_keeps_the_order_the_rows_lie_in() {
    let rendered = page(&query("events"));
    assert_eq!(
        rendered.sql,
        "SELECT `day`, `city`, `note` FROM `events` ORDER BY `city` ASC, `day` ASC \
         LIMIT {p1:Int64} OFFSET {p2:Int64}"
    );
    assert_eq!(rendered.binds, [BindValue::Int(51), BindValue::Int(0)]);
    let rendered = page(&query("log"));
    assert_eq!(
        rendered.sql,
        "SELECT `المدينة`, `a``b\\\\c` FROM `log` LIMIT {p1:Int64} OFFSET {p2:Int64}"
    );
}

#[test]
fn the_users_sort_comes_before_that_order() {
    let mut sorted = query("events");
    sorted.sort = Some(Sort {
        column: "day",
        direction: SortDirection::Desc,
    });
    let sql = page(&sorted).sql;
    assert!(
        sql.contains("ORDER BY `day` DESC, `city` ASC LIMIT"),
        "{sql}"
    );
}

#[test]
fn a_search_reads_the_text_of_a_column_and_a_filter_the_column_itself() {
    let mut searched = query("events");
    searched.search = Some(Search {
        column: "note",
        text: "50%_a\\b!",
    });
    searched.filter = Some(Filter {
        column: "day",
        value: "2026-01-31",
    });
    let rendered = page(&searched);
    assert!(
        rendered
            .sql
            .contains("WHERE toString(`note`) ILIKE {p1:String} AND `day` = {p2:String} ORDER BY"),
        "{}",
        rendered.sql
    );
    assert_eq!(rendered.binds[0], text("%50\\%\\_a\\\\b!%"));
    assert_eq!(rendered.binds[1], text("2026-01-31"));

    let export = export_sql(&catalog(), &searched, 5000, ClickHouse).unwrap();
    assert!(export.sql.ends_with(" LIMIT {p3:Int64}"), "{}", export.sql);
    assert_eq!(export.binds[2], BindValue::Int(5001));
}

#[test]
fn a_search_of_a_decimal_reads_the_digits_that_the_page_draws() {
    let mut searched = query("goods");
    searched.search = Some(Search {
        column: "price",
        text: "47.10",
    });
    let sql = page(&searched).sql;
    let condition = "WHERE toJSONString(`price`) ILIKE {p1:String} LIMIT";
    assert!(sql.contains(condition), "{sql}");
}
