//! The whole query path against a real ClickHouse server.
#![cfg(feature = "live-clickhouse")]

#[cfg(test)]
mod clickhouse_support;
mod leaving;

use std::time::{Duration, Instant};

use bi_engine::EngineError;
use bi_engine::drill::RowsBy;
use bi_engine::executor::{Execution, Format, Query, Status, execute_by};
use bi_engine::limits::QueryLimiter;
use bi_engine::source::Sources;
use bi_engine::template::{VarKind, Variable};
use clickhouse_support::{as_account, as_owner, body, project, roomy, rows, run, run_in};
use leaving::left_after;
use serde_json::{Value, json};

#[tokio::test]
async fn every_type_end_to_end() {
    let answer = rows(&run("SELECT * FROM types ORDER BY id").await);
    assert_eq!(
        answer[0],
        json!([
            1,
            -128,
            -2147483648_i64,
            "9223372036854775807",
            "18446744073709551615",
            "-57896044618658097711785492504343953926634992332820282019728792003956564819968",
            "-1234567890123456.7891",
            0.1,
            3.5,
            true,
            "مرحبا بالعالم",
            "ab",
            "paid",
            "happy",
            "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
            "10.0.0.1",
            "2001:db8::1",
            "2024-02-29",
            "1925-01-01",
            "2024-05-06T07:08:09",
            "2024-05-06T07:08:09",
            "2024-05-06T07:08:09.500",
            "[1,null,3]",
            "{\"k\":1}",
            "[1,\"a\"]"
        ])
    );
    // A list, a map and a tuple are never NULL.
    let nulls = answer[1].as_array().unwrap();
    assert_eq!(nulls[0], 2);
    assert!(nulls[1..22].iter().all(Value::is_null), "{nulls:?}");
    assert_eq!(nulls[22..], [json!("[]"), json!("{}"), json!("[0,\"\"]")]);
}

#[tokio::test]
async fn csv_spells_times_as_the_server_does() {
    let sql = "SELECT c_time, c_zoned, c_time64, c_date FROM types WHERE id = 1";
    let execution = run_in(&Sources::new(), &roomy(), sql, &[], Format::Csv).await;
    assert_eq!(execution.status, Status::Ok, "{:?}", execution.error);
    assert_eq!(
        body(&execution),
        "\u{feff}c_time,c_zoned,c_time64,c_date\r\n\
         2024-05-06 07:08:09,2024-05-06 07:08:09,2024-05-06 07:08:09.500,2024-02-29\r\n"
    );
}

#[tokio::test]
async fn computed_values_have_their_types_too() {
    let sql = "SELECT toInt64(1) + 1, toDecimal64(1.5, 2), 'x', now() > toDateTime('2020-01-01'), \
               ['a', 'b'], map('k', 1.5), toFloat32(1) / 3, nan, 1 / 0, NULL";
    let answer = rows(&run(sql).await);
    assert_eq!(
        answer[0],
        json!([
            2,
            "1.50",
            "x",
            1,
            "[\"a\",\"b\"]",
            "{\"k\":1.5}",
            0.3333333333333333,
            null,
            null,
            null
        ])
    );
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_owned()).collect()
}

fn variable<'a>(name: &'a str, kind: VarKind, values: &'a [String]) -> Variable<'a> {
    Variable {
        name,
        kind,
        multiple: values.len() > 1,
        values,
    }
}

#[tokio::test]
async fn a_filter_reaches_the_server_as_a_value_of_its_type() {
    let (ids, from) = (strings(&["2", "4"]), strings(&["2024-01-01"]));
    let (note, skipped) = (strings(&["order 5"]), strings(&[""]));
    let vars = [
        variable("ids", VarKind::Number, &ids),
        variable("from", VarKind::Date, &from),
        variable("note", VarKind::Text, &note),
        variable("skipped", VarKind::Number, &skipped),
    ];
    let sql = "SELECT id FROM orders WHERE id IN ({{ids}}) AND {{from}} < today() \
               [[AND id = {{skipped}}]] [[OR note = {{note}}]] ORDER BY id";
    let sources = Sources::new();
    let execution = run_in(&sources, &roomy(), sql, &vars, Format::Json).await;
    assert_eq!(rows(&execution), json!([[2], [4], [5]]));

    // What the server would read as an escape, a quote or a marker stays as typed.
    for odd in [r"a\tb\\", "it's", "{p1:String}", "%_'\"`", "سطر\nثانٍ\t"] {
        let odd = strings(&[odd]);
        let vars = [variable("odd", VarKind::Text, &odd)];
        let sql = "SELECT {{odd}} AS odd";
        let execution = run_in(&sources, &roomy(), sql, &vars, Format::Json).await;
        assert_eq!(rows(&execution), json!([odd]));
    }
}

/// A day begins at midnight in the zone of the column it is compared with.
#[tokio::test]
async fn a_date_filter_is_compared_with_days_and_times() {
    let sources = Sources::new();
    for (column, day, found) in [
        ("c_date", "2024-02-29", true),
        ("c_date32", "1925-01-01", true),
        ("toDate(c_zoned)", "2024-05-06", true),
        ("toDate(c_zoned)", "2024-05-05", false),
    ] {
        let values = strings(&[day]);
        let vars = [variable("day", VarKind::Date, &values)];
        let sql = format!("SELECT id FROM types WHERE {column} = {{{{day}}}}");
        let execution = run_in(&sources, &roomy(), &sql, &vars, Format::Json).await;
        let wanted = if found { json!([[1]]) } else { json!([]) };
        assert_eq!(rows(&execution), wanted, "{column} = {day}");
    }
    // Midnight in Riyadh, where it is still the day before in UTC.
    let values = strings(&["2024-05-06"]);
    let vars = [variable("day", VarKind::Date, &values)];
    let sql = "SELECT id FROM marks WHERE zoned = {{day}}";
    let execution = run_in(&sources, &roomy(), sql, &vars, Format::Json).await;
    assert_eq!(rows(&execution), json!([[2]]));
}

#[tokio::test]
async fn the_guard_runs_before_the_database() {
    for sql in [
        "SELECT sleep(1)",
        "SELECT * FROM other_db.secret",
        "SELECT * FROM system.tables",
        "SELECT 1 IN (other_db.secret)",
        "SELECT file('/etc/hostname')",
        "SELECT * FROM url('http://127.0.0.1/', 'CSV', 'a String')",
        "SELECT dictGet('other_db.names', 'name', 1)",
        "INSERT INTO numbers VALUES (1)",
        "SELECT 1 SETTINGS readonly = 0",
    ] {
        let execution = run(sql).await;
        assert_eq!(execution.status, Status::Blocked, "{sql}");
    }
}

/// The view tells what the server was asked, which no query may ask itself.
#[tokio::test]
async fn every_account_reads_only_and_an_account_with_no_settings_reads_nothing() {
    let sql = "SELECT level, cancels FROM asked_with";
    for (account, level) in [("reader", "1"), ("steady", "2")] {
        let project = as_account(account, account);
        let execution = run_in(&Sources::new(), &project, sql, &[], Format::Json).await;
        assert_eq!(rows(&execution), json!([[level, "true"]]), "{account}");
    }
    for (account, password, expected) in [
        ("locked", "locked", EngineError::SourceAccountRestricted),
        ("capped", "capped", EngineError::SourceAccountRestricted),
        ("reader", "wrong", EngineError::SourceUnavailable),
        ("nobody", "nobody", EngineError::SourceUnavailable),
    ] {
        let project = as_account(account, password);
        let execution = run_in(&Sources::new(), &project, sql, &[], Format::Json).await;
        assert_eq!(execution.error, Some(expected), "{account}");
    }
}

#[tokio::test]
async fn what_the_account_may_not_read_is_a_query_error() {
    for sql in ["SELECT * FROM hidden", "SELECT salary FROM staff"] {
        assert_eq!(
            run(sql).await.error,
            Some(EngineError::QueryFailed),
            "{sql}"
        );
    }
    let mut elsewhere = roomy();
    elsewhere.db_name = "nowhere`; DROP TABLE shop.orders".to_owned();
    let sql = "SELECT count() FROM orders";
    let execution = run_in(&Sources::new(), &elsewhere, sql, &[], Format::Json).await;
    assert_ne!(execution.status, Status::Ok);
    assert_eq!(rows(&run(sql).await), json!([[100]]));
}

#[tokio::test]
async fn rows_stop_at_max_rows_and_the_next_query_still_works() {
    let sources = Sources::new();
    let tight = project(10, 1 << 20, Duration::from_secs(10));
    for _ in 0..2 {
        let sql = "SELECT n FROM numbers ORDER BY n";
        let cut = run_in(&sources, &tight, sql, &[], Format::Json).await;
        assert_eq!(cut.status, Status::Truncated, "{:?}", cut.error);
        assert_eq!(cut.rows, 10);
    }
}

/// The next query comes at once and has to wait for its turn. Whatever the
/// server still answers to the one that was left must not reach it.
#[tokio::test]
async fn a_query_left_at_any_point_spoils_no_other() {
    let (sources, project) = (Sources::new(), roomy());
    let ask = |sql: String| {
        let (sources, project) = (&sources, &project);
        async move { run_in(sources, project, &sql, &[], Format::Json).await }
    };
    for waits in 0.. {
        let sql = format!("SELECT n, repeat('x', 500) AS wide, {waits} AS waits FROM numbers");
        let ended = left_after(waits, ask(sql)).await;
        let next = ask("SELECT 6 * 7 AS answer".to_owned()).await;
        assert_eq!(rows(&next), json!([[42]]), "left after {waits} waits");
        if let Some(run) = ended {
            assert_eq!(rows(&run).as_array().map(Vec::len), Some(1000));
            assert!(waits > 1, "the rows came after {waits} waits");
            break;
        }
    }
}

#[tokio::test]
async fn a_slow_query_ends_as_a_timeout() {
    let slow = project(5000, 1 << 20, Duration::from_millis(500));
    let sql = "SELECT count() FROM numbers(1000000000000) WHERE cityHash64(number) = 1";
    let started = Instant::now();
    let execution = run_in(&Sources::new(), &slow, sql, &[], Format::Json).await;
    assert_eq!(execution.status, Status::Timeout, "{:?}", execution.error);
    assert!(started.elapsed() < Duration::from_secs(5));
}

/// How many of the reader's queries that hold `mark` the server still runs,
/// once there are `wanted` of them or ten seconds have passed.
async fn running(mark: &str, wanted: &str) -> String {
    let started = Instant::now();
    loop {
        let count = as_owner(format!(
            "SELECT count() FROM system.processes WHERE user = 'reader' AND query LIKE '%{mark}%'"
        ))
        .await;
        if count == wanted || started.elapsed() > Duration::from_secs(10) {
            return count;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn a_query_nobody_waits_for_ends_on_the_server() {
    let patient = project(5000, 1 << 20, Duration::from_secs(60));
    let sql = "SELECT count() FROM numbers(1000000000000) WHERE cityHash64(number) = 20261229";
    let left = tokio::spawn(async move {
        run_in(&Sources::new(), &patient, sql, &[], Format::Json).await;
    });
    assert_eq!(running("20261229", "1").await, "1");
    left.abort();
    assert_eq!(running("20261229", "0").await, "0");
}

/// More than a megabyte of rows is on its way when the server fails.
#[tokio::test]
async fn an_error_after_the_first_rows_is_no_answer() {
    let wide = project(2_000_000, 64 << 20, Duration::from_secs(20));
    let sql = "SELECT number, throwIf(number = 900000) FROM numbers(1000000)";
    let execution = run_in(&Sources::new(), &wide, sql, &[], Format::Json).await;
    assert_eq!(execution.status, Status::Error);
    assert_eq!(execution.error, Some(EngineError::QueryFailed));
    // The same rows without the failure are all there.
    let sql = "SELECT number, throwIf(number = 2000000) FROM numbers(1000000)";
    let execution = run_in(&Sources::new(), &wide, sql, &[], Format::Json).await;
    assert_eq!((execution.status, execution.rows), (Status::Ok, 1_000_000));
}

#[tokio::test]
async fn the_side_of_a_join_with_no_pair_is_null_where_the_query_asks() {
    let sql = "SELECT c.id, o.id FROM customers AS c \
               LEFT JOIN orders AS o ON o.id = c.id * 50 WHERE c.id <= 3 ORDER BY c.id";
    let zeros = rows(&run(sql).await);
    assert_eq!(zeros, json!([[1, 50], [2, 100], [3, 0]]));
    let asked = format!("{sql} SETTINGS join_use_nulls = 1");
    let nulls = rows(&run(&asked).await);
    assert_eq!(nulls, json!([[1, 50], [2, 100], [3, null]]));
}

/// `sql` has the number filter `upto`; `upto` empty means the filter is unset.
async fn rows_by(sql: &str, column: &str, value: &str, upto: &str) -> Execution {
    let upto = strings(&[upto]);
    let vars = [variable("upto", VarKind::Number, &upto)];
    let format = Format::Json;
    let query = Query {
        sql,
        vars: &vars,
        format,
    };
    let by = [RowsBy { column, value }];
    let limiter = QueryLimiter::new(4);
    execute_by(&Sources::new(), &limiter, &roomy(), &query, &by).await
}

#[tokio::test]
async fn the_clicked_value_is_compared_as_text_whatever_the_column_holds() {
    let sql = "SELECT id, customer_id, note FROM orders [[WHERE id <= {{upto}}]] ORDER BY id;";
    // An integer column, with a variable before the wrapper's own marker.
    let opened = rows(&rows_by(sql, "customer_id", "3", "50").await);
    let ids: Vec<_> = opened.as_array().unwrap().iter().map(|r| &r[0]).collect();
    assert_eq!(ids, [2, 12, 22, 32, 42]);
    // A text column, a note with `%`, and values that are not SQL.
    let opened = rows(&rows_by(sql, "note", "50% off", "").await);
    assert_eq!(opened.as_array().unwrap().len(), 4);
    for hostile in ["x' OR '1'='1", "'; DROP TABLE orders; --", "\\"] {
        let opened = rows(&rows_by(sql, "note", hostile, "").await);
        assert_eq!(opened, json!([]), "{hostile}");
    }
    // A column the source does not return is the database's error.
    let missing = rows_by(sql, "nope", "1", "").await;
    assert_eq!(missing.error, Some(EngineError::QueryFailed));
    // A line comment on the last line does not swallow the wrapper, and the
    // settings of the query stay at its end.
    for source in [
        "SELECT id FROM orders -- end",
        "SELECT id FROM orders SETTINGS join_use_nulls = 1",
    ] {
        let opened = rows(&rows_by(source, "id", "7", "").await);
        assert_eq!(opened, json!([[7]]), "{source}");
    }
}
