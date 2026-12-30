//! What the guard does for a project on Trino, Starburst or Presto. What reads
//! what was seen on Trino 484, 476 and 435 and on Presto 0.300 and 0.290.

use sqlparser::keywords::ALL_KEYWORDS;

use crate::EngineError::{
    self, SqlEmpty, SqlForbiddenFunction, SqlForeignDatabase, SqlMultipleStatements, SqlNotSelect,
    SqlUnsupported,
};
use crate::guard::check_for;
use crate::log_probe::capture;
use crate::source::SourceKind::{Presto, Trino};

const DB: &str = "hive.sales";

fn accepts(queries: &[&str]) {
    for kind in [Trino, Presto] {
        for sql in queries {
            assert_eq!(check_for(sql, DB, kind), Ok(()), "{sql:?}");
        }
    }
}

fn rejects(expected: &EngineError, queries: &[&str]) {
    for kind in [Trino, Presto] {
        for sql in queries {
            let found = check_for(sql, DB, kind);
            assert_eq!(found.as_ref(), Err(expected), "{sql:?}");
        }
    }
}

/// Refused, whichever way: the parser may not read it at all, which is as good
/// as a refusal.
fn refused(queries: &[&str]) {
    for sql in queries {
        let found = check_for(sql, DB, Trino);
        assert!(found.is_err(), "{sql:?} was let through");
    }
}

#[test]
fn accepts_ordinary_reads() {
    accepts(&[
        "SELECT id, name FROM customers WHERE id >  5  ORDER BY name OFFSET  10  LIMIT  51 ",
        "SELECT 1;",
        "SELECT 1 -- a comment",
        "SELECT 1 -- a comment\r\n, 2",
        "SELECT /* a /* comment */ 1",
        "SELECT * FROM orders AS o JOIN customers c ON c.id = o.customer_id LEFT JOIN cities USING (id)",
        "SELECT \"الاسم\" AS \"مبلغ\" FROM \"الطلبات\" WHERE \"الاسم\" =  'الرياض' ",
        "WITH a AS (SELECT 1 AS id), b (n) AS (SELECT id FROM a) SELECT n FROM b",
        "SELECT day, count(*) FROM orders GROUP BY 1 HAVING count(*) > 5 ORDER BY 2 DESC NULLS LAST LIMIT ALL",
        "SELECT a, b, sum(c) FROM t GROUP BY GROUPING SETS ((a, b), (a), ())",
        "SELECT a, sum(c) FROM t GROUP BY ROLLUP (a)",
        "SELECT a FROM t UNION ALL SELECT b FROM u EXCEPT SELECT c FROM v",
        "SELECT a FROM t FETCH FIRST 5 ROWS ONLY",
        "SELECT * FROM (VALUES (1, 'a'), (2, 'b')) AS t (id, name)",
        "SELECT * FROM orders TABLESAMPLE BERNOULLI (10)",
        "SELECT * FROM orders CROSS JOIN LATERAL (SELECT max(day) FROM days WHERE id = orders.id) AS l",
    ]);
}

#[test]
fn accepts_the_expressions_of_a_report() {
    accepts(&[
        "SELECT date_trunc('month', created_at), date_add('day', -7, current_date), current_timestamp, localtime FROM orders",
        "SELECT DATE '2026-01-31', TIMESTAMP '2026-01-31 10:00:00 UTC', INTERVAL '7' DAY, X'41', DECIMAL '1.50'",
        "SELECT CAST(a AS decimal(18, 2)), TRY_CAST(b AS double), CAST(c AS array(varchar)), CAST(d AS row(x bigint, y varchar)) FROM t",
        "SELECT created_at AT TIME ZONE 'Asia/Riyadh', EXTRACT(YEAR FROM created_at), at_timezone(created_at, current_timezone()) FROM t",
        "SELECT sum(total) FILTER (WHERE status = 'paid'), approx_percentile(total, 0.5), count(DISTINCT id) FROM orders",
        "SELECT sum(total) OVER (PARTITION BY city ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW) FROM orders",
        "SELECT lag(total) IGNORE NULLS OVER (ORDER BY day), array_agg(id ORDER BY day) FROM orders",
        "SELECT transform(a, x -> x * 2), reduce(a, 0, (s, x) -> s + x, s -> s), filter(a, x -> x IS NOT NULL) FROM t",
        "SELECT a[1], m['k'], r.x, r.y.z, t.r.x.y.z, ARRAY[1, 2], MAP(ARRAY['a'], ARRAY[1]), ROW(1, 'a') FROM t",
        "SELECT a || 'b', a IS DISTINCT FROM b, a LIKE 'x!_%' ESCAPE '!', a % 2, a <> 1, a != 2 FROM t",
        "SELECT CASE WHEN a THEN 1 ELSE 2 END, IF(a, 1), COALESCE(a, b), NULLIF(a, 0), TRY(1 / 0) FROM t",
        "SELECT trim(BOTH ' ' FROM a), substring(a FROM 1 FOR 2), position('a' IN b), concat(a, b) FROM t",
        "SELECT json_extract_scalar(a, '$.b'), json_format(json_parse(a)), regexp_replace(a, '\\d+$', '$1') FROM t",
        "SELECT a FROM t WHERE a IN (1, 2) AND b BETWEEN 1 AND 2 AND EXISTS (SELECT 1 FROM u) AND c = ANY (SELECT 1)",
        "SELECT lambda, date, user, \"limit\", t.offset FROM t",
    ]);
}

#[test]
fn accepts_the_two_tables_that_count() {
    accepts(&[
        "SELECT n FROM UNNEST(ARRAY[1, 2]) AS t (n)",
        "SELECT o.id, tag, n FROM orders o CROSS JOIN unnest(o.tags) WITH ORDINALITY AS t (tag, n)",
        "SELECT * FROM UNNEST(sequence(DATE '2026-01-01', DATE '2026-02-01')) AS t (day)",
        "SELECT * FROM TABLE(sequence(1, 5))",
        "SELECT * FROM TABLE(sequence(start => 1, stop => 5)) AS t (n)",
    ]);
    // What stands in them is judged like the rest.
    rejects(
        &SqlForeignDatabase,
        &[
            "SELECT * FROM UNNEST((SELECT array_agg(id) FROM other.secret)) AS t (n)",
            "SELECT * FROM TABLE(sequence(1, (SELECT max(id) FROM other.secret)))",
        ],
    );
}

#[test]
fn refuses_every_other_call_in_a_from() {
    rejects(
        &SqlForbiddenFunction,
        &[
            "SELECT * FROM TABLE(system.query(query => 'SELECT * FROM other.secret'))",
            "SELECT * FROM TABLE(hive.system.query(query => 'SELECT 1'))",
            "SELECT * FROM TABLE(query('SELECT 1'))",
            "SELECT * FROM TABLE(sales.sequence(1, 5))",
            "SELECT * FROM TABLE(exclude_columns(input => 1))",
            "SELECT * FROM TABLE(a.table_changes('other', 'secret', 1))",
            "SELECT * FROM TABLE(aFunctionOfTheNextVersion())",
            "SELECT * FROM TABLE((SELECT 1))",
            "SELECT * FROM orders, TABLE(system.query(query => 'SELECT 1'))",
            "SELECT * FROM sequence(1, 5)",
            "SELECT * FROM query('SELECT 1')",
            "SELECT * FROM system.query('SELECT 1')",
            "SELECT * FROM sales.unnest(ARRAY[1])",
            "SELECT * FROM \"unnest\"(ARRAY[1])",
            "SELECT * FROM orders, LATERAL unnest(ARRAY[1])",
        ],
    );
    refused(&[
        "SELECT * FROM TABLE(exclude_columns(input => TABLE(other.secret), columns => DESCRIPTOR(a)))",
        "SELECT * FROM TABLE(query(TABLE(other.secret)))",
    ]);
}

#[test]
fn accepts_the_schema_of_the_project_alone() {
    accepts(&[
        "SELECT * FROM sales.orders",
        "SELECT * FROM hive.sales.orders",
        "SELECT * FROM \"hive\".\"sales\".\"orders\"",
        // Every name is kept in small letters, one in quotes too.
        "SELECT * FROM Hive.\"SALES\".Orders",
        "SELECT hive.sales.orders.id, sales.orders.id FROM hive.sales.orders",
        "SELECT sales.a_function(id), hive.sales.a_function(id) FROM orders",
    ]);
    rejects(
        &SqlForeignDatabase,
        &[
            "SELECT * FROM other.secret",
            "SELECT * FROM hive.other.secret",
            "SELECT * FROM other.sales.secret",
            "SELECT * FROM hive.secret",
            "SELECT * FROM hive.sales.orders.secret",
            "SELECT * FROM information_schema.tables",
            "SELECT * FROM hive.information_schema.tables",
            "SELECT * FROM system.runtime.queries",
            "SELECT * FROM jmx.current.\"java.lang:type=runtime\"",
            "SELECT * FROM orders JOIN other.secret ON 1 = 1",
            "SELECT * FROM orders CROSS JOIN other.secret",
            "SELECT * FROM orders, other.secret",
            "SELECT * FROM orders NATURAL JOIN (other.secret)",
            "SELECT * FROM (orders CROSS JOIN other.secret)",
            "SELECT * FROM orders WHERE id = (SELECT max(id) FROM other.secret)",
            "SELECT 1 UNION ALL SELECT id FROM other.secret",
            "WITH a AS (SELECT * FROM other.secret) SELECT * FROM a",
            "SELECT transform(a, x -> (SELECT max(id) FROM other.secret)) FROM t",
            "SELECT system.builtin.lower('A')",
            "SELECT presto.default.lower('A')",
            "SELECT other.a_function(1)",
        ],
    );
    let db = "hive.a.b";
    assert_eq!(check_for("SELECT * FROM \"a.b\".t", db, Trino), Ok(()));
    for (sql, db) in [
        ("SELECT * FROM a.b.t", db),
        ("SELECT * FROM a.t", db),
        // Not a name of a database there, so nothing is a part of it.
        ("SELECT * FROM sales.orders", "sales"),
        ("SELECT * FROM sales.orders", ".sales"),
    ] {
        assert_eq!(check_for(sql, db, Trino), Err(SqlForeignDatabase), "{sql}");
    }
}

#[test]
fn refuses_whatever_is_no_single_read() {
    refused(&[
        "INSERT INTO t VALUES (1)",
        "INSERT INTO t SELECT 1",
        "UPDATE t SET a = 1",
        "DELETE FROM t",
        "MERGE INTO t USING u ON t.id = u.id WHEN MATCHED THEN DELETE",
        "TRUNCATE TABLE t",
        "DROP TABLE t",
        "DROP SCHEMA hive.sales CASCADE",
        "CREATE TABLE a AS SELECT 1",
        "CREATE OR REPLACE VIEW a AS SELECT 1",
        "ALTER TABLE t EXECUTE optimize",
        "REFRESH MATERIALIZED VIEW a",
        "ANALYZE t",
        "CALL system.runtime.kill_query('a')",
        "PREPARE a FROM SELECT 1",
        "EXECUTE a USING 1",
        "EXECUTE IMMEDIATE 'SELECT 1'",
        "SET SESSION query_max_run_time = '1d'",
        "SET ROLE admin",
        "USE other.secret",
        "GRANT SELECT ON t TO a",
        "SHOW TABLES FROM other",
        "SHOW CREATE TABLE other.secret",
        "DESCRIBE other.secret",
        "EXPLAIN SELECT 1",
        "EXPLAIN ANALYZE SELECT 1",
        "TABLE other.secret",
        "START TRANSACTION",
        "WITH FUNCTION f() RETURNS bigint RETURN 1 SELECT f()",
        "WITH SESSION query_max_run_time = '1d' SELECT 1",
        "SELECT * FROM (SHOW TABLES FROM other)",
        "SELECT * FROM orders FOR VERSION AS OF 1",
        "SELECT * INTO a FROM t",
    ]);
    rejects(&SqlNotSelect, &["DROP TABLE t", "INSERT INTO t SELECT 1"]);
    rejects(&SqlMultipleStatements, &["SELECT 1; SELECT 2"]);
    rejects(&SqlEmpty, &["", " \n", "-- a comment"]);
}

#[test]
fn refuses_functions_that_reach_past_the_query() {
    rejects(
        &SqlForbiddenFunction,
        &[
            "SELECT current_user",
            "SELECT CURRENT_USER, 1",
            "SELECT id FROM orders WHERE owner = current_user",
            "SELECT current_groups()",
            "SELECT \"$current_user\"()",
            "SELECT \"$literal$integer\"(1)",
            "SELECT create_vector_index('other.secret', 'a')",
            "SELECT \"Create_Vector_Index\"(1)",
            "SELECT transform(a, x -> current_user) FROM t",
        ],
    );
    accepts(&[
        "SELECT \"current_user\", t.current_user FROM t",
        "SELECT current_catalog, current_schema, version(), current_timezone()",
    ]);
}

#[test]
fn refuses_what_the_servers_do_not_know() {
    rejects(
        &SqlUnsupported,
        &[
            "SELECT `a` FROM t",
            "SELECT * FROM `other`.`secret`",
            "SELECT [a] FROM t WHERE a = ?",
            "SELECT $1",
            "SELECT $$a$$",
            "SELECT a$b FROM t",
            "SELECT 1 # a comment",
            "SELECT @a",
            "SELECT a::varchar FROM t",
            "SELECT {'a': 1}",
            "SELECT 5 & 3",
            "SELECT U&'\\0041'",
            "SELECT اسم FROM t",
            "SELECT * FROM “other”.secret",
            "SELECT ‘a’",
            "SELECT 5 − 3",
            "SELECT\u{a0}1",
            "SELECT\u{b}1",
            "SELECT 'a\0b'",
            // Cut in another place than the parser cuts it.
            "SELECT 0b101",
            "SELECT 1a FROM t",
            "SELECT 1 -- a comment\r, 2",
            "SELECT 1 -- a comment\r FROM other.secret\n",
        ],
    );
    // No quote is escaped, so the text ends where it seems to go on.
    rejects(
        &SqlForeignDatabase,
        &["SELECT 'a\\', (SELECT max(id) FROM other.secret) --'"],
    );
    // Read by the servers as a value of a type, and by none as a column.
    refused(&["SELECT ipaddress '10.0.0.1'", "SELECT N'a'", "SELECT E'a'"]);
}

/// Neither is kept for the clause: each names a table here, and a second one
/// follows it.
#[test]
fn a_limit_without_a_number_is_a_name() {
    for word in ["limit", "OFFSET"] {
        for place in [
            "SELECT * FROM orders {} (a, b), other.secret",
            "SELECT * FROM orders {}, other.secret",
            "SELECT * FROM orders AS {}, other.secret",
            "SELECT * FROM orders {} CROSS JOIN other.secret",
            "SELECT * FROM (SELECT 1 FROM orders {} (a)), orders",
            "SELECT {} FROM orders",
            "SELECT * FROM orders {} id",
            "SELECT * FROM orders {} (5)",
        ] {
            let sql = place.replace("{}", word);
            assert_eq!(check_for(&sql, DB, Trino), Err(SqlUnsupported), "{sql}");
        }
    }
}

/// The other places where the grammar of the newest server has a table.
#[test]
fn a_table_is_seen_or_refused_wherever_one_may_stand() {
    refused(&[
        "SELECT 1 UNION TABLE other.secret",
        "SELECT 1 UNION ALL CORRESPONDING SELECT id FROM other.secret",
        "(TABLE hive.other.secret)",
        "SELECT * FROM (TABLE other.secret)",
        "WITH a AS (TABLE other.secret) SELECT * FROM a",
        "SELECT * FROM NEAREST (FROM other.secret MATCH true)",
        "SELECT * FROM orders CROSS JOIN NEAREST (FROM other.secret s MATCH s.id < orders.id)",
        "SELECT 1.FROM other.secret",
        "SELECT 1FROM other.secret",
        "SELECT 'a'FROM other.secret",
        "SELECT * FROM other.secret MATCH_RECOGNIZE (PATTERN (A) DEFINE A AS true)",
        "SELECT * FROM JSON_TABLE((SELECT max(a) FROM other.secret), 'lax $' COLUMNS (a bigint))",
        "SELECT * FROM orders ORDER BY (SELECT max(id) FROM other.secret)",
        "SELECT * FROM orders TABLESAMPLE BERNOULLI ((SELECT max(id) FROM other.secret))",
        "SELECT listagg(a, ',') WITHIN GROUP (ORDER BY (SELECT max(id) FROM other.secret)) FROM t",
        "SELECT sum(a) OVER w FROM t WINDOW w AS (ORDER BY (SELECT max(id) FROM other.secret))",
        "SELECT sum(a) FILTER (WHERE a > (SELECT max(id) FROM other.secret)) FROM t",
        "SELECT a[(SELECT max(id) FROM other.secret)] FROM t",
        "SELECT a FROM t GROUP BY ROLLUP ((SELECT max(id) FROM other.secret))",
        "VALUES (1), ((SELECT max(id) FROM other.secret))",
    ]);
}

/// The servers keep few words for themselves, and the parser many more. Each of
/// these is a name to a server wherever the word is not kept.
#[test]
fn no_word_after_a_table_hides_the_next() {
    for place in [
        "SELECT 1 FROM orders {} (a, b), other.secret",
        "SELECT 1 FROM orders {}, other.secret",
        "SELECT 1 FROM orders AS {}, other.secret",
        "SELECT 1 FROM orders AS {} (a), other.secret",
        "SELECT 1 FROM orders {} JOIN other.secret ON true",
        "SELECT 1 FROM orders {} CROSS JOIN other.secret",
        "SELECT 1 FROM orders o {} (a, b), other.secret",
        "SELECT 1 FROM (SELECT 1) {} (a), other.secret",
        "SELECT 1 FROM {}, other.secret",
        "SELECT 1 FROM {} (a), other.secret",
        "SELECT 1 {} (a) FROM orders, other.secret",
        "WITH {} AS (SELECT 1) SELECT 1 FROM {}, other.secret",
        "WITH {} (a) AS (SELECT 1) SELECT 1 FROM {} {}, other.secret",
    ] {
        for word in ALL_KEYWORDS {
            let sql = place.replace("{}", word);
            assert!(check_for(&sql, DB, Trino).is_err(), "{sql}");
        }
    }
}

/// The values of the filters stand in the text of a query here.
#[test]
fn a_query_that_is_not_read_leaves_no_word_of_it_in_the_log() {
    for sql in [
        "SELECT 1 FROM t WHERE name = 'a' secret_name",
        "SELECT 1 FROM t WHERE name = 'secret_name",
        "SELECT CASE WHEN a THEN 1 END, 1 END secret_name",
    ] {
        let (log, _guard) = capture();
        assert_eq!(check_for(sql, DB, Trino), Err(SqlUnsupported), "{sql}");
        let log = log.text();
        assert!(log.contains("could not parse"), "{log}");
        assert!(!log.contains("secret_name"), "{log}");
    }
}
