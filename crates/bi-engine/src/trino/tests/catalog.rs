//! What the project's place holds, and whether it is there at all.

use super::*;
use crate::trino::catalog::{check, load};

fn deadline() -> Instant {
    Instant::now() + Duration::from_secs(10)
}

/// An answer whose columns are all texts.
fn listed(columns: &[&str], rows: &[&str]) -> String {
    let columns = columns.iter();
    let columns = columns.map(|name| format!(r#"{{"name":"{name}","type":"varchar"}}"#));
    let columns = columns.collect::<Vec<_>>().join(",");
    let rows = rows.join(",");
    let parts = format!(r#""columns":[{columns}],"data":[{rows}],"#);
    said(&document("", &parts))
}

#[tokio::test]
async fn the_catalog_lists_the_tables_that_have_columns() {
    let server = serve(&[
        listed(
            &["table_name", "table_type"],
            &[
                r#"["orders","BASE TABLE"]"#,
                r#"["طلبات","VIEW"]"#,
                r#"["empty","BASE TABLE"]"#,
            ],
        ),
        listed(
            &["table_name", "column_name", "data_type", "is_nullable"],
            &[
                r#"["orders","id","bigint","NO"]"#,
                r#"["orders","at","timestamp(3) with time zone","YES"]"#,
                r#"["orders","total","decimal(10,2)","YES"]"#,
                r#"["طلبات","رقم","array(row(x integer))","YES"]"#,
                r#"["new","id","bigint","YES"]"#,
            ],
        ),
    ]);
    let client = client(&server, Presto);
    let catalog = load(&client, "Hive.Sales", deadline()).await.unwrap();
    let seen = catalog.tables.iter().map(|table| {
        let columns = table.columns.iter();
        let columns = columns.map(|c| (c.name.as_str(), c.data_type.as_str(), c.nullable));
        (table.name.as_str(), table.view, columns.collect::<Vec<_>>())
    });
    assert_eq!(
        seen.collect::<Vec<_>>(),
        [
            (
                "orders",
                false,
                vec![
                    ("id", "bigint", false),
                    ("at", "timestamp with time zone", true),
                    ("total", "decimal", true),
                ]
            ),
            ("طلبات", true, vec![("رقم", "array", true)]),
        ]
    );
    for request in server.requests.lock().unwrap().iter() {
        assert!(
            request.contains("WHERE table_schema =  'sales'  ORDER BY"),
            "{request}"
        );
    }
}

/// `SELECT 1` succeeds in a catalog and a schema that are not there.
#[tokio::test]
async fn a_place_that_is_not_there_is_told() {
    let failed = |name: &str| said(&document("", &failure(name)));
    for (answer, expected) in [
        (listed(&["schema_name"], &[r#"["sales"]"#]), Ok(())),
        (listed(&["schema_name"], &[]), Err(SourceUnavailable)),
        (failed("CATALOG_NOT_FOUND"), Err(SourceUnavailable)),
        // What Presto calls it.
        (failed("SYNTAX_ERROR"), Err(SourceUnavailable)),
        (failed("EXCEEDED_TIME_LIMIT"), Err(QueryTimeout)),
    ] {
        let server = serve(&[answer]);
        let client = client(&server, Presto);
        assert_eq!(check(&client, "Hive.Sales", deadline()).await, expected);
        let requests = server.requests.lock().unwrap();
        let asked = "FROM information_schema.schemata WHERE schema_name =  'sales' ";
        assert!(requests[0].contains(asked), "{}", requests[0]);
    }
}
