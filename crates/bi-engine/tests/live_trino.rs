//! The whole query path against a real Trino or Presto server.
#![cfg(feature = "live-trino")]

mod leaving;
#[cfg(test)]
mod trino_support;

use std::time::{Duration, Instant};

use bi_engine::EngineError;
use bi_engine::drill::RowsBy;
use bi_engine::executor::{Execution, Format, Query, Status, execute_by};
use bi_engine::explorer::check_db_name;
use bi_engine::guard::linked_filters;
use bi_engine::limits::QueryLimiter;
use bi_engine::source::{SourceKind, Sources};
use bi_engine::template::{VarKind, Variable};
use leaving::left_after;
use serde_json::{Value, json};
use trino_support::{as_owner, body, kind, project, roomy, rows, run, run_in};

/// Twelve digits of numbers to add up, which no server is through with.
const ENDLESS: &str = "SELECT count(*) FROM numbers a CROSS JOIN numbers b CROSS JOIN numbers c \
                       CROSS JOIN numbers d WHERE a.n * b.n + c.n * d.n = ";

#[tokio::test]
async fn every_type_end_to_end() {
    let answer = rows(&run("SELECT * FROM types ORDER BY id").await);
    assert_eq!(
        answer[0],
        json!([
            1,
            -128,
            32767,
            -2147483648_i64,
            "9223372036854775807",
            "-1234567890123456.7891",
            "12345678901234567890123456789012345678",
            0.1,
            3.5,
            true,
            "مرحبا بالعالم",
            "abc",
            "ab",
            "AP8Q",
            "{\"a\":[1,\"ب\"]}",
            "2024-02-29",
            "07:08:09",
            "2024-05-06T07:08:09.500",
            "2024-05-06T07:08:09.500Z",
            "2024-05-06 07:08:09 Asia/Riyadh",
            "2 00:00:00.000",
            "0-3",
            "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
            "10.0.0.1",
            "[1,null,3]",
            "{\"k\":1}",
            "[1,\"a\"]"
        ])
    );
    let nulls = answer[1].as_array().unwrap();
    assert_eq!(nulls[0], 2);
    assert!(nulls[1..].iter().all(Value::is_null), "{nulls:?}");
}

#[tokio::test]
async fn csv_spells_times_as_a_sheet_reads_them() {
    let sql = "SELECT c_date, c_time, c_stamp, c_zoned, c_riyadh, c_array FROM types WHERE id = 1";
    let execution = run_in(&Sources::new(), &roomy(), sql, &[], Format::Csv).await;
    assert_eq!(execution.status, Status::Ok, "{:?}", execution.error);
    assert_eq!(
        body(&execution),
        "\u{feff}c_date,c_time,c_stamp,c_zoned,c_riyadh,c_array\r\n\
         2024-02-29,07:08:09,2024-05-06 07:08:09.500,2024-05-06 07:08:09.500+00,\
         2024-05-06 07:08:09 Asia/Riyadh,\"[1,null,3]\"\r\n"
    );
}

#[tokio::test]
async fn computed_values_have_their_types_too() {
    let sql = "SELECT CAST(1 AS bigint) + 1, DECIMAL '1.50' * 2, 'x', \
               now() > TIMESTAMP '2020-01-01 00:00:00 UTC', ARRAY['a', 'b'], \
               MAP(ARRAY['k'], ARRAY[1.5e0]), CAST(1 AS double) / 3, nan(), 1e0 / 0, NULL";
    let answer = rows(&run(sql).await);
    assert_eq!(
        answer[0],
        json!([
            2,
            "3.00",
            "x",
            true,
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

/// The rows of `sql` with one filter in it.
async fn with_filter(sql: &str, name: &str, kind: VarKind, value: &str) -> Value {
    let values = strings(&[value]);
    let vars = [variable(name, kind, &values)];
    let execution = run_in(&Sources::new(), &roomy(), sql, &vars, Format::Json).await;
    rows(&execution)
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
    let sql = "SELECT id FROM orders WHERE id IN ({{ids}}) AND {{from}} < current_date \
               [[AND id = {{skipped}}]] [[OR note = {{note}}]] ORDER BY id";
    let execution = run_in(&Sources::new(), &roomy(), sql, &vars, Format::Json).await;
    assert_eq!(rows(&execution), json!([[2], [4], [5]]));

    // A sign beside a sign would begin a comment.
    for (number, left) in [
        ("-5", json!([[10]])),
        ("0.5", json!([["4.5"]])),
        ("9223372036854775807", json!([["-9223372036854775802"]])),
    ] {
        let found = with_filter("SELECT 5-{{n}} AS n", "n", VarKind::Number, number).await;
        assert_eq!(found, left, "{number}");
    }
    for number in ["-9223372036854775808", "18446744073709551615"] {
        let found = with_filter("SELECT {{n}} AS n", "n", VarKind::Number, number).await;
        assert_eq!(found, json!([[number]]));
    }
}

/// The value stands in the text of the query, so whatever could end it, begin a
/// comment or be read as a mark has to come back as it was typed.
#[tokio::test]
async fn a_text_of_any_kind_stays_the_value_it_is() {
    for odd in [
        "' OR '1' = '1",
        "' OR 1=1 --",
        "\\' OR 1=1 --",
        "'; DROP TABLE orders; --",
        "' || (SELECT max(id) FROM other.secret) || '",
        "a\\",
        "\\",
        "''",
        "'",
        "\"",
        "`",
        "/*",
        "*/",
        "--",
        ";",
        "$$",
        "?",
        "{{odd}}",
        "[[x]]",
        "%_!",
        "U&'",
        "\r",
        "\n",
        "سطر\r\nثانٍ\t",
        "\u{1}",
        "\u{7f}",
        "\u{a0}",
        "\u{2028}",
        "\u{feff}",
        "\u{1F600}",
        "e\u{301}",
    ] {
        let same = with_filter("SELECT {{odd}} AS odd", "odd", VarKind::Text, odd).await;
        assert_eq!(same, json!([[odd]]));
        let sql = "SELECT count(*) FROM orders WHERE note = {{odd}}";
        let none = with_filter(sql, "odd", VarKind::Text, odd).await;
        assert_eq!(none, json!([[0]]), "{odd:?}");
    }
}

/// These servers refuse the sign that ends a statement in every editor.
#[tokio::test]
async fn a_query_may_end_with_its_sign_and_a_comment() {
    for sql in [
        "SELECT 7;",
        "SELECT 7 ; -- one; two\n",
        "SELECT 7 /* a; */; /* b */",
    ] {
        assert_eq!(rows(&run(sql).await), json!([[7]]), "{sql}");
    }
}

#[tokio::test]
async fn the_list_of_a_linked_filter_is_of_the_value_chosen_before_it() {
    let keys = |column: &str| {
        format!("SELECT DISTINCT {column} FROM marks WHERE {column} IS NOT NULL ORDER BY {column}")
    };
    for (parent, value, ids) in [
        ("word", "true", json!([[1]])),
        ("price", "47.10", json!([[1]])),
        // The blanks that fill the column are not in the value.
        ("code", "ab", json!([[1]])),
        ("code", "a b", json!([[5]])),
        ("code", "a", json!([])),
        ("day", "2024-05-06", json!([[1], [4]])),
    ] {
        let linked = linked_filters(&keys(parent), &keys("id"), "memory.shop", kind()).unwrap();
        let found = with_filter(&linked.child_sql, "parent", VarKind::Text, value).await;
        assert_eq!(found, ids, "{parent} is {value}");
    }
}

#[tokio::test]
async fn a_date_filter_is_compared_with_days_and_times() {
    for (condition, day, found) in [
        ("c_date = {{day}}", "2024-02-29", true),
        ("c_date = {{day}}", "2024-02-28", false),
        ("CAST(c_stamp AS date) = {{day}}", "2024-05-06", true),
        ("c_stamp >= {{day}}", "2024-05-06", true),
        ("c_stamp >= {{day}}", "2024-05-07", false),
        // At midnight where the server is, which is in UTC here.
        ("c_zoned >= {{day}}", "2024-05-06", true),
        ("c_zoned < {{day}} + INTERVAL '1' DAY", "2024-05-06", true),
        ("c_zoned < {{day}}", "2024-05-06", false),
    ] {
        let sql = format!("SELECT id FROM types WHERE {condition}");
        let wanted = if found { json!([[1]]) } else { json!([]) };
        let got = with_filter(&sql, "day", VarKind::Date, day).await;
        assert_eq!(got, wanted, "{condition}, {day}");
    }
}

#[tokio::test]
async fn the_guard_runs_before_the_database() {
    for sql in [
        "SELECT * FROM other.secret",
        "SELECT * FROM memory.other.secret",
        "SELECT * FROM tpch.tiny.nation",
        "SELECT * FROM information_schema.tables",
        "SELECT * FROM system.runtime.queries",
        "SELECT * FROM TABLE(system.query(query => 'SELECT 1'))",
        "SELECT * FROM TABLE(exclude_columns(input => TABLE(other.secret), columns => DESCRIPTOR(a)))",
        "SELECT current_user",
        "SELECT * FROM orders limit (a, b, c), other.secret",
        "CREATE TABLE kept AS SELECT 1 AS id",
        "INSERT INTO numbers VALUES (1)",
        "DROP TABLE orders",
        "CALL system.runtime.kill_query('a')",
        "SET SESSION query_max_run_time = '1d'",
    ] {
        let execution = run(sql).await;
        assert_eq!(execution.status, Status::Blocked, "{sql}");
    }
}

#[tokio::test]
async fn what_the_account_may_not_read_is_a_query_error() {
    for sql in [
        "SELECT nope FROM orders",
        "SELECT * FROM nope",
        "SELECT 1 / 0",
    ] {
        let execution = run(sql).await;
        assert_eq!(execution.error, Some(EngineError::QueryFailed), "{sql}");
    }
    for sql in ["SELECT * FROM hidden", "SELECT salary FROM staff"] {
        let execution = run(sql).await;
        // Presto lets every account read here.
        let error = (kind() == SourceKind::Trino).then_some(EngineError::QueryFailed);
        assert_eq!(execution.error, error, "{sql}");
    }
}

/// A query that names no table has an answer wherever it is asked, so a wrong
/// catalog or schema would only be seen by the first card.
#[tokio::test]
async fn a_catalog_or_a_schema_that_is_not_there_is_told_when_it_is_saved() {
    for (db_name, is_there) in [
        ("memory.shop", true),
        ("Memory.SHOP", true),
        ("memory.nope", false),
        ("nope.shop", false),
    ] {
        let mut project = roomy();
        project.db_name = db_name.to_owned();
        let sources = Sources::new();
        let checked = check_db_name(&sources, &QueryLimiter::new(4), &project).await;
        let expected = is_there.then_some(()).ok_or(EngineError::SourceUnavailable);
        assert_eq!(checked, expected, "{db_name}");
        let sql = "SELECT count(*) FROM orders";
        let execution = run_in(&sources, &project, sql, &[], Format::Json).await;
        assert_eq!(execution.status == Status::Ok, is_there, "{db_name}");
    }
}

#[tokio::test]
async fn rows_stop_at_max_rows_and_the_next_query_still_works() {
    let sources = Sources::new();
    let tight = project(10, 1 << 20, Duration::from_secs(20));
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
        let sql = format!("SELECT n, rpad('x', 500, 'x') AS wide, {waits} AS waits FROM numbers");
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

/// How many of the reader's queries that hold `mark` the server still runs,
/// once there are `wanted` of them or ten seconds have passed.
async fn running(mark: &str, wanted: u64) -> Option<u64> {
    let started = Instant::now();
    loop {
        let counted = as_owner(format!(
            "SELECT count(*) FROM system.runtime.queries WHERE \"user\" = 'reader' \
             AND state NOT IN ('FINISHED', 'FAILED') AND query LIKE '%{mark}%'"
        ))
        .await;
        let count = counted[0][0].as_u64();
        if count == Some(wanted) || started.elapsed() > Duration::from_secs(10) {
            return count;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn a_slow_query_ends_as_a_timeout_and_on_the_server_too() {
    let slow = project(5000, 1 << 20, Duration::from_secs(2));
    let started = Instant::now();
    let sql = format!("{ENDLESS}20261230");
    let execution = run_in(&Sources::new(), &slow, &sql, &[], Format::Json).await;
    assert_eq!(execution.status, Status::Timeout, "{:?}", execution.error);
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(running("20261230", 0).await, Some(0));
}

#[tokio::test]
async fn a_query_nobody_waits_for_ends_on_the_server() {
    let patient = project(5000, 1 << 20, Duration::from_secs(60));
    let left = tokio::spawn(async move {
        let sql = format!("{ENDLESS}20261231");
        run_in(&Sources::new(), &patient, &sql, &[], Format::Json).await;
    });
    assert_eq!(running("20261231", 1).await, Some(1));
    left.abort();
    assert_eq!(running("20261231", 0).await, Some(0));
}

/// The rows of the first half come while the server still counts for the second,
/// which ends in an error.
#[tokio::test]
async fn an_error_after_the_first_rows_is_no_answer() {
    let sql = "SELECT n FROM numbers UNION ALL \
               SELECT 1 / (count(*) - 1000000000) FROM numbers a CROSS JOIN numbers b \
               CROSS JOIN numbers c WHERE a.n + b.n + c.n > 0";
    let patient = |max_rows| project(max_rows, 1 << 20, Duration::from_secs(60));
    let cut = run_in(&Sources::new(), &patient(10), sql, &[], Format::Json).await;
    assert_eq!((cut.status, cut.rows), (Status::Truncated, 10));
    let whole = run_in(&Sources::new(), &patient(5000), sql, &[], Format::Json).await;
    assert_eq!(whole.status, Status::Error);
    assert_eq!(whole.error, Some(EngineError::QueryFailed));
}

/// More rows than one document of an answer has room for.
#[tokio::test]
async fn a_long_answer_is_read_to_its_last_row() {
    let wide = project(2_000_000, 64 << 20, Duration::from_secs(60));
    let sql = "SELECT a.n * 1000 + b.n AS n, 'word' AS word FROM numbers a CROSS JOIN numbers b";
    let execution = run_in(&Sources::new(), &wide, sql, &[], Format::Csv).await;
    assert_eq!((execution.status, execution.rows), (Status::Ok, 1_000_000));
    let csv = body(&execution);
    let numbers = csv
        .lines()
        .skip(1)
        .map(|line| line.split_once(',').unwrap());
    let sum: u64 = numbers.map(|(n, _)| n.parse::<u64>().unwrap()).sum();
    assert_eq!(sum, 501_000_500_000);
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
    let opened = rows(&rows_by(sql, "customer_id", "3", "50").await);
    let mut ids: Vec<_> = opened.as_array().unwrap().iter().collect();
    ids.sort_by_key(|row| row[0].as_i64());
    let ids: Vec<_> = ids.iter().map(|row| &row[0]).collect();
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
    // A line comment on the last line does not swallow the wrapper.
    let opened = rows(&rows_by("SELECT id FROM orders -- end", "id", "7", "").await);
    assert_eq!(opened, json!([[7]]));
}
