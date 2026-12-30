//! The pages of a table on Trino or Presto.

use super::*;
use crate::guard::check_for;
use crate::source::SourceKind::{Presto, Trino};

fn catalog() -> Catalog {
    let column = |&(name, data_type): &(&str, &str)| Column {
        name: name.to_owned(),
        data_type: data_type.to_owned(),
        nullable: true,
        primary_key: false,
    };
    let columns = [
        ("id", "bigint"),
        ("المدينة", "varchar"),
        ("a\"b", "varchar"),
        ("ratio", "double"),
        ("tags", "array"),
        ("picture", "varbinary"),
    ];
    Catalog::new(vec![Table {
        name: "orders".to_owned(),
        view: false,
        approx_rows: None,
        sorted_by: Vec::new(),
        columns: columns.iter().map(column).collect(),
        relations: Vec::new(),
    }])
}

const QUERY: TableQuery<'_> = TableQuery {
    table: "orders",
    sort: None,
    search: None,
    filter: None,
};

/// The query for the second page, without what every page of the table begins
/// and ends with. The guard judges it as it does one that a person writes.
fn page(query: &TableQuery<'_>) -> String {
    let second = PageRequest {
        number: 2,
        size: 50,
    };
    let rendered = page_sql(&catalog(), query, second, Trino).unwrap();
    assert_eq!(
        rendered,
        page_sql(&catalog(), query, second, Presto).unwrap()
    );
    assert_eq!(rendered.binds, []);
    assert_eq!(check_for(&rendered.sql, "hive.sales", Trino), Ok(()));
    let sql = rendered.sql.strip_prefix(
        "SELECT \"id\", \"المدينة\", \"a\"\"b\", \"ratio\", \"tags\", \"picture\" FROM \"orders\"",
    );
    let sql = sql.and_then(|sql| sql.strip_suffix(" OFFSET  50  LIMIT  51 "));
    sql.unwrap_or_else(|| panic!("{}", rendered.sql)).to_owned()
}

#[test]
fn a_page_names_its_columns_and_skips_before_it_counts() {
    assert_eq!(page(&QUERY), "");
    let sort = Some(Sort {
        column: "المدينة",
        direction: SortDirection::Desc,
    });
    assert_eq!(
        page(&TableQuery { sort, ..QUERY }),
        " ORDER BY \"المدينة\" DESC"
    );
    let export = export_sql(&catalog(), &QUERY, 5000, Trino).unwrap();
    assert!(export.sql.ends_with("\"orders\" LIMIT  5001 "));
}

#[test]
fn a_search_reads_the_text_of_a_column_in_any_letter_case() {
    for (column, text) in [
        ("id", "CAST(\"id\" AS varchar)"),
        ("المدينة", "CAST(\"المدينة\" AS varchar)"),
        ("ratio", "json_format(CAST(\"ratio\" AS json))"),
        ("tags", "json_format(CAST(\"tags\" AS json))"),
        ("picture", "to_base64(\"picture\")"),
    ] {
        let search = Some(Search {
            column,
            text: "50%_it's!",
        });
        assert_eq!(
            page(&TableQuery { search, ..QUERY }),
            format!(" WHERE lower({text}) LIKE lower( '%50!%!_it''s!!%' ) ESCAPE '!'")
        );
    }
}

#[test]
fn a_filter_finds_what_the_page_draws_as_the_value() {
    let filter = Some(Filter {
        column: "id",
        value: "7",
    });
    assert_eq!(
        page(&TableQuery { filter, ..QUERY }),
        " WHERE (TRY_CAST(\"id\" AS varchar) =  '7'  OR (typeof(\"id\") LIKE 'char(%' \
         AND rtrim(TRY_CAST(\"id\" AS varchar)) =  '7' ) \
         OR (typeof(\"id\") IN ('double', 'real') \
         AND TRY_CAST(format('%s', \"id\") AS double) =  (7.0) ))"
    );
}
