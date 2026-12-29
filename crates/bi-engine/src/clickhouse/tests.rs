//! What is sent to a server and what is made of its answers, tried on one that
//! says what the test gives it to say: an error in the middle of the rows, or
//! an answer that breaks off, is not to be had from a real one at will. The
//! answers are those that the servers 24.8, 25.8 and 26.12 gave.

mod server;

use std::net::TcpListener;
use std::time::Duration;

use tokio::time::Instant;

use self::server::{Server, broken_off, failed, said, serve};
use super::read::read;
use super::session::{Address, Client};
use crate::EngineError::{
    self, QueryFailed, QueryTimeout, SourceAccountRestricted, SourceNotConfigured,
    SourceUnavailable, SqlTooLong,
};
use crate::executor::{Fetched, Format, Sink};
use crate::limits::Limits;
use crate::log_probe::capture;
use crate::template::{BindValue, Rendered};

const PASSWORD: &str = "p@ss:w/rd%41";
const ROW_LIMITS: Limits = Limits {
    max_rows: 100,
    max_bytes: 1 << 16,
};

fn level(level: u8) -> String {
    said(&format!("[\"l\"]\n[\"String\"]\n[\"{level}\"]\n"))
}

const HEADER: &str = "[\"id\", \"name\"]\n[\"Int64\", \"Nullable(String)\"]\n";

fn client(server: &Server) -> Client {
    let address = Address::from_fields("127.0.0.1", server.port, "reader", PASSWORD).unwrap();
    Client::new(address, "shop", 1, Duration::from_millis(2500)).unwrap()
}

fn query(sql: &str, binds: Vec<BindValue>) -> Rendered {
    let sql = sql.to_owned();
    Rendered { sql, binds }
}

async fn fetch(
    client: &Client,
    rendered: &Rendered,
    limits: Limits,
    page_rows: Option<u64>,
) -> Result<(String, Fetched), EngineError> {
    let deadline = Instant::now() + Duration::from_secs(10);
    let sink = Sink::Buffer(Format::Json);
    let fetched = read(client, rendered, limits, sink, page_rows, deadline).await?;
    let text = String::from_utf8(fetched.output.chunks.concat()).unwrap();
    Ok((text, fetched))
}

/// What one query gives when the server answers it with `answer`.
async fn answered(answer: String) -> Result<String, EngineError> {
    let server = serve(&[level(0), answer]);
    let rendered = query("SELECT id, name FROM customers", Vec::new());
    let fetched = fetch(&client(&server), &rendered, ROW_LIMITS, None).await;
    fetched.map(|(text, _)| text)
}

#[tokio::test]
async fn a_request_says_who_asks_what_is_set_and_which_values() {
    let rows = said(&format!("{HEADER}[1, \"سارة\"]\n[2, null]\n"));
    let server = serve(&[level(0), rows.clone(), rows]);
    let client = client(&server);
    let binds = vec![
        BindValue::Text("a\\b\tc\nd\0 & é".to_owned()),
        BindValue::Int(-5),
        BindValue::UInt(u64::MAX),
        BindValue::Float(1e300),
        BindValue::Date("2026-01-31".to_owned()),
    ];
    let first = query("SELECT {p1:String}", binds);
    let (text, _) = fetch(&client, &first, ROW_LIMITS, None).await.unwrap();
    assert!(text.contains(r#"[1,"سارة"],[2,null]"#), "{text}");
    let joined = "SELECT 1 FROM a SETTINGS join_use_nulls = 1";
    let second = query(joined, Vec::new());
    fetch(&client, &second, ROW_LIMITS, None).await.unwrap();

    let requests = server.requests.lock().unwrap();
    // The level of the account is asked once, and with no settings.
    let [level, first, second] = requests.as_slice() else {
        panic!("{requests:?}");
    };
    for request in requests.iter() {
        assert!(request.starts_with("POST /?database=shop&default_format=JSONCompactEachRow"));
        // `reader:p@ss:w/rd%41`
        assert!(request.contains("uthorization: Basic cmVhZGVyOnBAc3M6dy9yZCU0MQ==\r\n"));
    }
    assert!(!level.contains("readonly=") && !level.contains("max_execution_time"));
    for expected in [
        "&readonly=1&",
        "&max_execution_time=2.5&",
        "&cancel_http_readonly_queries_on_client_close=1&",
        "&param_p1=a%5C%5Cb%5Ctc%5Cnd%5C0+%26+%C3%A9&",
        "&param_p2=-5&",
        "&param_p3=18446744073709551615&",
        "&param_p4=1e300&",
        "&param_p5=2026-01-31 ",
    ] {
        assert!(first.contains(expected), "{expected} in {first}");
    }
    assert!(first.ends_with("\r\n\r\nSELECT {p1:String}"), "{first}");
    assert!(!first.contains("join_use_nulls"));
    assert!(second.contains("&join_use_nulls=1 "), "{second}");
}

/// The account's own profile may say to answer from the rows it got to.
#[tokio::test]
async fn no_limit_of_the_account_may_leave_rows_out_in_silence() {
    let server = serve(&[level(0), said(HEADER)]);
    let rendered = query("SELECT 1", Vec::new());
    fetch(&client(&server), &rendered, ROW_LIMITS, None)
        .await
        .unwrap();
    let requests = server.requests.lock().unwrap();
    for name in [
        "timeout_overflow_mode",
        "timeout_overflow_mode_leaf",
        "read_overflow_mode",
        "read_overflow_mode_leaf",
        "result_overflow_mode",
        "group_by_overflow_mode",
        "sort_overflow_mode",
        "set_overflow_mode",
        "join_overflow_mode",
        "transfer_overflow_mode",
        "distinct_overflow_mode",
    ] {
        assert!(requests[1].contains(&format!("&{name}=throw&")), "{name}");
    }
}

/// The values stand in the address, and one that is too long is never sent.
#[tokio::test]
async fn values_too_long_for_an_address_are_told_as_such() {
    let server = serve(&[level(0), said(HEADER)]);
    let client = client(&server);
    let of = |length: usize| {
        query(
            "SELECT {p1:String}",
            vec![BindValue::Text("x".repeat(length))],
        )
    };
    let long = fetch(&client, &of(65_534), ROW_LIMITS, None).await;
    assert_eq!(long.map(drop), Err(SqlTooLong));
    let fits = fetch(&client, &of(64_000), ROW_LIMITS, None).await;
    assert_eq!(fits.map(drop), Ok(()));
    assert_eq!(server.requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn an_account_is_asked_for_no_less_than_its_level() {
    let rendered = query("SELECT 1", Vec::new());
    let rows = || said(HEADER);
    // At level 2 the setting stays as it is. An account whose level changes
    // refuses one query, and is asked again before the next.
    let server = serve(&[level(2), rows(), failed(164), level(0), rows()]);
    let kept = client(&server);
    let mut results = Vec::new();
    for _ in 0..3 {
        let fetched = fetch(&kept, &rendered, ROW_LIMITS, None).await;
        results.push(fetched.map(drop));
    }
    assert_eq!(results, [Ok(()), Err(QueryFailed), Ok(())]);
    let sent: Vec<bool> = server
        .requests
        .lock()
        .unwrap()
        .iter()
        .map(|r| r.contains("&readonly=2&"))
        .collect();
    assert_eq!(sent, [false, true, true, false, false]);

    // One that takes no settings gives no query a limit, so none is sent.
    let server = serve(&[level(1), level(1)]);
    let kept = client(&server);
    for _ in 0..2 {
        let fetched = fetch(&kept, &rendered, ROW_LIMITS, None).await;
        assert_eq!(fetched.map(drop), Err(SourceAccountRestricted));
    }
    assert_eq!(server.requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn an_error_is_told_wherever_it_stands() {
    for (number, expected) in [
        (62, QueryFailed),
        (497, QueryFailed),
        (159, QueryTimeout),
        (452, SourceAccountRestricted),
        (516, SourceUnavailable),
        (81, SourceUnavailable),
        (202, SourceUnavailable),
    ] {
        let early = answered(failed(number)).await;
        assert_eq!(early.as_ref(), Err(&expected), "{number}");
        let error = format!("Code: {number}. DB::Exception: 'secret' (version 1.2.3)\n");
        for late in [
            broken_off(&format!(
                "{HEADER}[1, \"a\"]\n\r\n__exception__\r\nqwertyuiopasdfgh\r\n{error}"
            )),
            broken_off(&format!("{HEADER}[1, \"a\"]\n__exception__\r\n{error}")),
            said(&format!("{HEADER}[1, \"a\"]\n{error}")),
        ] {
            assert_eq!(answered(late).await.as_ref(), Err(&expected), "{number}");
        }
    }
}

#[tokio::test]
async fn a_part_of_an_answer_is_no_answer() {
    let page = |status: &str, text: &str| {
        let length = text.len();
        format!("HTTP/1.1 {status}\r\nContent-Length: {length}\r\n\r\n{text}")
    };
    for answer in [
        broken_off(&format!("{HEADER}[1, \"a\"]\n")),
        broken_off(&format!("{HEADER}[1, \"a")),
        broken_off(HEADER),
        broken_off(""),
        said(""),
        said("[\"id\"]\n"),
        said("<html>\nWelcome\n</html>\nto\nthe page"),
        page("200 OK", "Ok.\n"),
        page("404 Not Found", "none"),
        page("302 Found\r\nLocation: http://127.0.0.1:1/", ""),
    ] {
        assert_eq!(
            answered(answer.clone()).await,
            Err(SourceUnavailable),
            "{answer}"
        );
    }
}

#[tokio::test]
async fn what_follows_the_rows_is_not_a_row() {
    let rows = r#""rows":[[1,"a"]]"#;
    for tail in [
        "",
        "\n[9, \"totals\"]\n",
        "\n[9, \"min\"]\n[9, \"max\"]\n",
        "\n\n",
    ] {
        let text = answered(said(&format!("{HEADER}[1, \"a\"]\n{tail}")))
            .await
            .unwrap();
        assert!(text.contains(rows), "{tail:?}: {text}");
    }
    let empty = answered(said(HEADER)).await.unwrap();
    assert!(empty.contains(r#""rows":[]"#), "{empty}");
}

#[tokio::test]
async fn a_row_too_long_to_hold_cuts_the_output_before_it() {
    let long = "x".repeat(4000);
    let server = serve(&[
        level(0),
        said(&format!(
            "{HEADER}[1, \"a\"]\n[2, \"{long}\"]\n[3, \"c\"]\n"
        )),
    ]);
    let limits = Limits {
        max_rows: 100,
        max_bytes: 1000,
    };
    let rendered = query("SELECT 1", Vec::new());
    let (text, fetched) = fetch(&client(&server), &rendered, limits, None)
        .await
        .unwrap();
    assert!(text.contains(r#""rows":[[1,"a"]]"#), "{text}");
    assert!(fetched.output.truncated);
    assert_eq!(fetched.output.rows, 1);
}

#[tokio::test]
async fn a_page_says_whether_another_follows() {
    let two = said(&format!("{HEADER}[1, \"a\"]\n[2, \"b\"]\n"));
    let server = serve(&[level(0), two.clone(), two]);
    let client = client(&server);
    let rendered = query("SELECT 1", Vec::new());
    for (page_rows, rows, has_next) in [(1, 1, true), (2, 2, false)] {
        let (_, fetched) = fetch(&client, &rendered, ROW_LIMITS, Some(page_rows))
            .await
            .unwrap();
        assert_eq!((fetched.output.rows, fetched.has_next), (rows, has_next));
    }
}

#[tokio::test]
async fn neither_the_log_nor_debug_tells_a_secret() {
    let (log, _guard) = capture();
    let gone = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();
    let nobody = Server {
        port: gone.port(),
        requests: Default::default(),
    };
    let late = format!("{HEADER}Code: 62. DB::Exception: SELECT 'marker-value' (version 1)\n");
    let server = serve(&[level(0), said(&late), broken_off(HEADER)]);
    let secret = query(
        "SELECT 'marker-sql', {p1:String}",
        vec![BindValue::Text("marker-value".to_owned())],
    );
    let (server, nobody) = (client(&server), client(&nobody));
    for (client, expected) in [
        (&nobody, SourceUnavailable),
        (&server, QueryFailed),
        (&server, SourceUnavailable),
    ] {
        let fetched = fetch(client, &secret, ROW_LIMITS, None).await;
        assert_eq!(fetched.map(drop), Err(expected));
    }
    let shown = format!("{} {server:?} {nobody:?}", log.text());
    assert!(shown.contains("project database is unavailable"), "{shown}");
    for secret in ["marker", PASSWORD, "p%40ss", "cmVhZGVy"] {
        assert!(!shown.contains(secret), "{secret} in {shown}");
    }
}

#[test]
fn an_address_is_read_from_a_url_or_from_its_fields() {
    let host = |address: Result<Address, EngineError>| address.map(|a| a.shown());
    for (url, expected) in [
        (
            "http://reader:secret@db.example:8123",
            Ok("http://db.example:8123/"),
        ),
        (
            "https://reader@db.example/clickhouse/",
            Ok("https://db.example/clickhouse/"),
        ),
        ("http://db.example:8123", Err(SourceNotConfigured)),
        (
            "http://db.example:8123/?user=reader",
            Err(SourceNotConfigured),
        ),
        (
            "http://reader:secret@db.example/#a",
            Err(SourceNotConfigured),
        ),
        (
            "clickhouse://reader:secret@db.example:9000",
            Err(SourceNotConfigured),
        ),
        ("", Err(SourceNotConfigured)),
    ] {
        assert_eq!(
            host(Address::from_url(url)),
            expected.map(str::to_owned),
            "{url}"
        );
    }
    for (name, port, expected) in [
        ("db.example", 8123, Ok("http://db.example:8123/")),
        ("db.example", 8443, Ok("https://db.example:8443/")),
        ("db.example", 443, Ok("https://db.example/")),
        ("::1", 8123, Ok("http://[::1]:8123/")),
        ("db.example/a", 8123, Err(SourceNotConfigured)),
        ("", 8123, Err(SourceNotConfigured)),
    ] {
        let address = Address::from_fields(name, port, "reader", "secret");
        assert_eq!(host(address), expected.map(str::to_owned), "{name}:{port}");
    }
}
