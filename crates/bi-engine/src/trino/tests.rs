//! What is sent to a server and what is made of its answers, tried on one that
//! says what the test gives it to say: an error in the middle of the rows, or
//! an answer that breaks off, is not to be had from a real one at will. The
//! answers are shaped as those of Trino 484 and Presto 0.300.

use std::time::Duration;

use tokio::time::Instant;

use super::catalog::load;
use super::read::read;
use super::session::Client;
use crate::EngineError::{self, QueryFailed, QueryTimeout, SourceUnavailable};
use crate::executor::{Fetched, Format, Sink};
use crate::http::Address;
use crate::http::fake_server::{Server, broken_off, refused, said, serve};
use crate::limits::Limits;
use crate::log_probe::capture;
use crate::source::SourceKind::{self, Presto, Trino};
use crate::template::Rendered;

const ROW_LIMITS: Limits = Limits {
    max_rows: 100,
    max_bytes: 1 << 16,
};

const COLUMNS: &str = r#""columns":[
    {"name":"id","type":"bigint","typeSignature":{"rawType":"bigint","arguments":[]}},
    {"name":"name","type":"varchar(20)","typeSignature":{"rawType":"varchar","arguments":[]}}],"#;

/// One document. `next` ends the address of the one after it.
fn document(next: &str, parts: &str) -> String {
    let next = match next {
        "" => String::new(),
        next => format!(r#""nextUri":"http://inside:8080/v1/statement/{next}","#),
    };
    format!(
        r#"{{"id":"1","infoUri":"http://inside:8080/ui/1",{next}{parts}"stats":{{"state":"RUNNING","nodes":[{{"a":"\"]}}"}}]}},"warnings":[]}}"#
    )
}

fn failure(name: &str) -> String {
    let error = r#""errorCode":1,"errorType":"USER_ERROR","failureInfo":{"stack":["a","b"]}"#;
    format!(r#""error":{{"message":"line 1:8: 'marker-value'","errorName":"{name}",{error}}},"#)
}

fn client(server: &Server, kind: SourceKind) -> Client {
    let address = Address::from_fields("127.0.0.1", server.port, "reader", None).unwrap();
    Client::new(address, kind, "Hive.Sales", 1, Duration::from_secs(5)).unwrap()
}

async fn fetch(
    client: &Client,
    sql: &str,
    format: Format,
    limits: Limits,
    page_rows: Option<u64>,
) -> Result<(String, Fetched), EngineError> {
    let rendered = Rendered {
        sql: sql.to_owned(),
        binds: Vec::new(),
    };
    let deadline = Instant::now() + Duration::from_secs(10);
    let sink = Sink::Buffer(format);
    let fetched = read(client, &rendered, limits, sink, page_rows, deadline).await?;
    let text = String::from_utf8(fetched.output.chunks.concat()).unwrap();
    Ok((text, fetched))
}

/// What one query gives when the server answers it with these.
async fn answered(answers: &[String]) -> Result<String, EngineError> {
    let server = serve(answers);
    let client = client(&server, Trino);
    let fetched = fetch(&client, "SELECT 1", Format::Json, ROW_LIMITS, None).await;
    fetched.map(|(text, _)| text)
}

fn rows(text: &str) -> &str {
    let rows = text.split_once(r#""rows":["#).unwrap().1;
    rows.rsplit_once(']').unwrap().0
}

#[tokio::test]
async fn a_request_says_who_asks_and_where_the_tables_are() {
    for (kind, prefix) in [(Trino, "x-trino"), (Presto, "x-presto")] {
        let server = serve(&[said(&document("", COLUMNS))]);
        let sql = "SELECT  'سارة;'  FROM a ; ";
        let fetched = fetch(&client(&server, kind), sql, Format::Json, ROW_LIMITS, None).await;
        assert_eq!(rows(&fetched.unwrap().0), "");
        let requests = server.requests.lock().unwrap();
        let [request] = requests.as_slice() else {
            panic!("{requests:?}");
        };
        for header in [
            "user: reader",
            "source: mijhar",
            "catalog: hive",
            "schema: sales",
            "client-capabilities: PARAMETRIC_DATETIME",
        ] {
            assert!(
                request.contains(&format!("\r\n{prefix}-{header}\r\n")),
                "{header}"
            );
        }
        let skips = request.contains("\r\nx-presto-session: offset_clause_enabled=true\r\n");
        assert_eq!(skips, kind == Presto);
        assert!(!request.contains("uthorization"));
        assert!(
            request.ends_with("\r\n\r\nSELECT  'سارة;'  FROM a"),
            "{request}"
        );
    }
}

#[tokio::test]
async fn an_answer_is_read_through_all_its_documents() {
    let server = serve(&[
        said(&document("queued/1/1?slug=a", "")),
        // Trino names the columns before the first row, and Presto with it.
        said(&document("executing/1/0", COLUMNS)),
        said(&document(
            "executing/1/1",
            &format!(r#"{COLUMNS}"data":[[1,"سارة"],[2,null]],"#),
        )),
        said(&document("executing/1/2", r#""data":[],"#)),
        said(&(document("executing/1/3", r#""data":[[3,"]],\"data\":[["]],"#) + "\n")),
        said(&document("", COLUMNS)),
    ]);
    let client = client(&server, Trino);
    let fetched = fetch(&client, "SELECT 1", Format::Json, ROW_LIMITS, None).await;
    let (text, _) = fetched.unwrap();
    assert_eq!(rows(&text), r#"[1,"سارة"],[2,null],[3,"]],\"data\":[["]"#);
    let requests = server.requests.lock().unwrap();
    let asked = requests
        .iter()
        .map(|request| request.lines().next().unwrap());
    assert_eq!(
        asked.collect::<Vec<_>>(),
        [
            "POST /v1/statement HTTP/1.1",
            "GET /v1/statement/queued/1/1?slug=a HTTP/1.1",
            "GET /v1/statement/executing/1/0 HTTP/1.1",
            "GET /v1/statement/executing/1/1 HTTP/1.1",
            "GET /v1/statement/executing/1/2 HTTP/1.1",
            "GET /v1/statement/executing/1/3 HTTP/1.1",
        ]
    );
}

#[tokio::test]
async fn an_error_is_told_wherever_it_stands() {
    let first = format!(r#"{COLUMNS}"data":[[1,"a"]],"#);
    for (name, expected) in [
        ("SYNTAX_ERROR", QueryFailed),
        ("DIVISION_BY_ZERO", QueryFailed),
        ("EXCEEDED_TIME_LIMIT", QueryTimeout),
        ("CATALOG_NOT_FOUND", SourceUnavailable),
        ("SERVER_STARTING_UP", SourceUnavailable),
    ] {
        let failure = failure(name);
        for answers in [
            vec![document("", &failure)],
            vec![document("queued/1/1", ""), document("", &failure)],
            vec![document("", &format!("{first}{failure}"))],
            vec![document("executing/1/1", &first), document("", &failure)],
        ] {
            let answers: Vec<String> = answers.iter().map(|text| said(text)).collect();
            assert_eq!(answered(&answers).await.as_ref(), Err(&expected), "{name}");
        }
    }
}

#[tokio::test]
async fn a_part_of_an_answer_is_no_answer() {
    let whole = document("", &format!(r#"{COLUMNS}"data":[[1,"a"]],"#));
    for answer in [
        broken_off(whole.trim_end_matches('}')),
        broken_off(whole.split_once("]]").unwrap().0),
        broken_off(""),
        said(""),
        said("<html>Welcome to the {page}</html>"),
        said("[1]"),
        said("{}"),
        said(&document("", "")),
        // Rows of a shape that was not asked for: in a store beside the server.
        said(&document(
            "",
            &format!(r#"{COLUMNS}"data":{{"encoding":"json","segments":[]}},"#),
        )),
        said(&whole.replace(r#"[1,"a"]"#, r#"[1,"a"]"a""#)),
        refused("401 Unauthorized"),
        refused("404 Not Found"),
        refused("302 Found\r\nLocation: http://127.0.0.1:1/"),
    ] {
        let found = answered(std::slice::from_ref(&answer)).await;
        assert_eq!(found, Err(SourceUnavailable), "{answer}");
    }
}

#[tokio::test]
async fn an_answer_that_is_not_read_to_its_end_is_stopped() {
    let long = "x".repeat(4000);
    let rows = |rows: &str| format!(r#"{COLUMNS}"data":[{rows}],"#);
    for (rows, limits, cut_to) in [
        (
            rows(r#"[1,"a"],[2,"b"]"#),
            Limits {
                max_rows: 1,
                ..ROW_LIMITS
            },
            1,
        ),
        (
            rows(&format!(r#"[1,"a"],[2,"{long}"],[3,"c"]"#)),
            Limits {
                max_bytes: 1000,
                ..ROW_LIMITS
            },
            1,
        ),
        (
            rows(&format!(r#"[1,"{long}"],[2,"b"]"#)),
            Limits {
                max_bytes: 1000,
                ..ROW_LIMITS
            },
            0,
        ),
    ] {
        let next = || said(&document("", COLUMNS));
        let answers = [
            said(&document("a/1", &rows)),
            refused("204 No Content"),
            next(),
        ];
        let server = serve(&answers);
        let client = client(&server, Trino);
        let fetched = fetch(&client, "SELECT 1", Format::Json, limits, None).await;
        let output = fetched.unwrap().1.output;
        assert_eq!(
            (output.rows, output.truncated),
            (cut_to, true),
            "{rows:.60}"
        );
        // The next query of the project comes after the server has stopped it.
        fetch(&client, "SELECT 2", Format::Json, limits, None)
            .await
            .unwrap();
        let requests = server.requests.lock().unwrap();
        assert!(
            requests[1].starts_with("DELETE /v1/statement/a/1 "),
            "{requests:?}"
        );
    }
}

#[tokio::test]
async fn a_page_says_whether_another_follows() {
    let two = said(&document(
        "",
        &format!(r#"{COLUMNS}"data":[[1,"a"],[2,"b"]],"#),
    ));
    let server = serve(&[two.clone(), two]);
    let client = client(&server, Trino);
    for (page_rows, rows, has_next) in [(1, 1, true), (2, 2, false)] {
        let fetched = fetch(
            &client,
            "SELECT 1",
            Format::Json,
            ROW_LIMITS,
            Some(page_rows),
        )
        .await;
        let fetched = fetched.unwrap().1;
        assert_eq!((fetched.output.rows, fetched.has_next), (rows, has_next));
    }
}

#[tokio::test]
async fn the_catalog_lists_the_tables_that_have_columns() {
    let listed = |columns: &[&str], rows: &[&str]| {
        let columns = columns.iter();
        let columns = columns.map(|name| format!(r#"{{"name":"{name}","type":"varchar"}}"#));
        let columns = columns.collect::<Vec<_>>().join(",");
        let rows = rows.join(",");
        let parts = format!(r#""columns":[{columns}],"data":[{rows}],"#);
        said(&document("", &parts))
    };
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
    let deadline = Instant::now() + Duration::from_secs(10);
    let catalog = load(&client, "Hive.Sales", deadline).await.unwrap();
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

/// The message of an error quotes the query, and the values stand in that.
#[tokio::test]
async fn the_log_tells_no_part_of_a_query() {
    let (log, _guard) = capture();
    let server = serve(&[said(&document("", &failure("COLUMN_NOT_FOUND")))]);
    let client = client(&server, Trino);
    let fetched = fetch(
        &client,
        "SELECT 'marker-value'",
        Format::Json,
        ROW_LIMITS,
        None,
    )
    .await;
    assert_eq!(fetched.map(drop), Err(QueryFailed));
    let log = log.text();
    assert!(log.contains("COLUMN_NOT_FOUND"), "{log}");
    assert!(!log.contains("marker"), "{log}");
}
