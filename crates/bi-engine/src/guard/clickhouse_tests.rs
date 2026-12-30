//! What the guard does for a ClickHouse project. An account may read files of
//! the server and other databases on it, whatever `readonly` says, and a query
//! names them in more places than elsewhere, so each of those is tried here.
//! What reads what was seen on the servers 24.8, 25.8 and 26.12.

use crate::EngineError::{
    self, SqlForbiddenFunction, SqlForeignDatabase, SqlMultipleStatements, SqlNotSelect,
    SqlUnsupported,
};
use crate::guard::check_for;
use crate::source::SourceKind::ClickHouse;

const DB: &str = "shop";

pub(super) fn accepts(queries: &[&str]) {
    for sql in queries {
        assert_eq!(check_for(sql, DB, ClickHouse), Ok(()), "{sql:?}");
    }
}

pub(super) fn rejects(expected: &EngineError, queries: &[&str]) {
    for sql in queries {
        let found = check_for(sql, DB, ClickHouse);
        assert_eq!(found.as_ref(), Err(expected), "{sql:?}");
    }
}

/// Refused, whichever way: the parser may not read it at all, which is as good
/// as a refusal.
fn refused(queries: &[&str]) {
    for sql in queries {
        let found = check_for(sql, DB, ClickHouse);
        assert!(found.is_err(), "{sql:?} was let through");
    }
}

#[test]
fn accepts_ordinary_reads() {
    accepts(&[
        "SELECT id, name FROM customers WHERE id > {p1:Int64} ORDER BY name LIMIT {p2:Int64} OFFSET {p3:Int64}",
        "SELECT 1;",
        "SELECT 1 -- a comment",
        "SELECT /* a /* nested */ comment */ 1",
        "SELECT * FROM shop.orders AS o JOIN shop.customers AS c ON c.id = o.customer_id",
        "SELECT `الاسم`, \"المبلغ\" AS \"مبلغ\" FROM `الطلبات`",
        "SELECT toStartOfMonth(created_at) AS month, sumIf(total, status = 'paid') FROM orders GROUP BY month",
        "SELECT toDate32(created_at) - toDayOfWeek(created_at) % 7, now() - INTERVAL 7 DAY, today() FROM orders",
        "SELECT city, quantile(0.9)(total), quantilesTDigest(0.5, 0.9)(total), topK(3)(status) FROM orders GROUP BY city WITH TOTALS",
        "SELECT day, count() FROM orders GROUP BY day WITH ROLLUP",
        "SELECT day, count() FROM orders GROUP BY day ORDER BY day WITH FILL FROM 1 TO 10 STEP 1",
        "SELECT * FROM orders FINAL WHERE id = 1",
        "SELECT * FROM orders SAMPLE 1/10",
        "SELECT * FROM orders PREWHERE id = 1 WHERE total > 5",
        "SELECT * FROM orders ORDER BY total DESC LIMIT 1 BY city",
        "SELECT number FROM numbers(10)",
        "SELECT number, rowNumberInAllBlocks() FROM numbers_mt(10) AS n",
        "SELECT sum(total) OVER (PARTITION BY city ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW) FROM orders",
        "SELECT arrayMap(x -> x * 2, [1, 2]), arrayFilter((x, y) -> x > y, a, b) FROM t",
        "SELECT count(), uniqExact(user), argMax(name, day) FROM t",
        "SELECT CASE WHEN total > 5 THEN 'a' ELSE 'b' END, if(a, b, c), multiIf(a, 1, b, 2, 3) FROM t",
        "SELECT CAST(a AS String), a::Date, toDecimal64(a, 2), a ILIKE '%b%' FROM t",
        "SELECT a FROM t WHERE a IN (SELECT id FROM b) AND c IN (1, 2) AND (d, e) IN ((1, 2), (3, 4))",
        "SELECT a FROM t UNION ALL SELECT b FROM u",
        "SELECT a FROM t UNION DISTINCT SELECT b FROM u",
        "SELECT format('{}', a), formatDateTime(day, '%Y-%m') FROM t",
        "SELECT '{p1:Identifier}', '$$', 'a\\'; DROP TABLE t', '#', '−' FROM t",
    ]);
}

#[test]
fn a_nested_value_is_read_by_its_path() {
    accepts(&[
        "SELECT t.1, t.2 FROM events",
        "SELECT data.user.address.city FROM events",
        "SELECT shop.events.data.user.address.city FROM shop.events",
        "SELECT tags[1], m['a'], length(tags) FROM events",
        "SELECT n.k, n.v FROM events ARRAY JOIN n",
        "SELECT k, v FROM events ARRAY JOIN n.k AS k, n.v AS v WHERE k = 1",
        "SELECT num, tag FROM events LEFT ARRAY JOIN tags AS tag, arrayEnumerate(tags) AS num",
        "SELECT tag FROM shop.events AS e ARRAY JOIN e.tags AS tag",
    ]);
}

#[test]
fn a_name_may_stand_for_a_value() {
    accepts(&[
        "WITH 5 AS a SELECT a FROM t",
        "WITH toDate('2026-01-01') AS a, 7 AS days SELECT a + days FROM t",
        "WITH (SELECT max(day) FROM orders) AS last SELECT last",
        "WITH [1, 2] AS a, (1, 2) AS b SELECT a, b",
        "WITH x -> x + 1 AS f SELECT f(1)",
        "WITH 5 AS end SELECT end",
        "WITH 5 AS a, b AS (SELECT a FROM t) SELECT * FROM b",
        "WITH b AS (WITH 5 AS a SELECT a FROM t) SELECT * FROM b",
        "SELECT * FROM (WITH 5 AS a SELECT a FROM t GROUP BY a WITH TOTALS)",
        "WITH b AS (SELECT 1 AS id) SELECT id FROM b",
    ]);
    // What the value holds is judged like the rest.
    rejects(
        &SqlForeignDatabase,
        &[
            "WITH (SELECT max(id) FROM other.secret) AS a SELECT a",
            "WITH b AS (WITH (SELECT 1 FROM other.secret) AS a SELECT a) SELECT * FROM b",
            "WITH 1 IN other.secret AS a SELECT a",
        ],
    );
    rejects(
        &SqlForbiddenFunction,
        &[
            "WITH file('/etc/hosts') AS a SELECT a",
            "WITH 5 AS a, hostName() AS b SELECT a, b",
            "WITH x -> file(x) AS f SELECT f('/etc/hosts')",
        ],
    );
}

#[test]
fn refuses_whatever_is_no_single_read() {
    refused(&[
        "",
        "INSERT INTO t VALUES (1)",
        "INSERT INTO FUNCTION file('a.csv') SELECT 1",
        "ALTER TABLE t DELETE WHERE 1",
        "DROP TABLE t",
        "TRUNCATE TABLE t",
        "CREATE TABLE a AS SELECT 1",
        "SET readonly = 0",
        "SYSTEM SHUTDOWN",
        "KILL QUERY WHERE 1",
        "USE other",
        "SHOW TABLES FROM other",
        "SHOW CREATE TABLE other.secret",
        "DESCRIBE TABLE other.secret",
        "EXPLAIN SELECT 1",
        "EXISTS TABLE other.secret",
        "CHECK TABLE t",
        "ATTACH TABLE t",
        "GRANT SELECT ON *.* TO a",
        "SELECT * FROM (DESCRIBE TABLE other.secret)",
        "SELECT * FROM (EXPLAIN SELECT 1)",
        "SELECT * FROM (SHOW TABLES FROM other)",
        "SELECT 1; SELECT 2",
        "SELECT 1 INTO OUTFILE 'a.csv'",
        "SELECT 1 FORMAT CSV",
        "SELECT * FROM (SELECT 1 FORMAT CSV)",
    ]);
    rejects(&SqlMultipleStatements, &["SELECT 1; SELECT 2"]);
    rejects(&SqlNotSelect, &["DROP TABLE t"]);
}

#[test]
fn refuses_the_tables_of_another_database() {
    rejects(
        &SqlForeignDatabase,
        &[
            "SELECT * FROM other.secret",
            "SELECT * FROM system.tables",
            "SELECT * FROM `information_schema`.tables",
            // The names of databases keep their case.
            "SELECT * FROM SHOP.orders",
            "SELECT * FROM orders JOIN other.secret ON 1 = 1",
            "SELECT * FROM orders, other.secret",
            "SELECT * FROM orders ANY LEFT JOIN other.secret ON 1 = 1",
            "SELECT * FROM orders WHERE id = (SELECT max(id) FROM other.secret)",
            "SELECT 1 UNION ALL SELECT id FROM other.secret",
            "SELECT id FROM orders FINAL JOIN other.secret USING (id)",
        ],
    );
}

#[test]
fn refuses_a_table_after_in() {
    rejects(
        &SqlForeignDatabase,
        &[
            "SELECT 7 IN other.secret",
            "SELECT 7 IN (other.secret)",
            "SELECT 7 IN ((other.secret))",
            "SELECT 7 NOT IN other.secret",
            "SELECT 7 GLOBAL IN other.secret",
            "SELECT 7 IN `other`.`secret`",
            "SELECT 7 IN a.b.c",
        ],
    );
    refused(&[
        "SELECT 7 IN (other.secret AS a)",
        "SELECT 7 IN other.secret AS a",
        "SELECT in(7, other.secret)",
        "SELECT globalNotIn(7, other.secret)",
        "SELECT `in`(7, other.secret)",
        "SELECT joinGet('other.secret', 'a', 1)",
        "SELECT dictGet('other.secret', 'a', 1)",
        "SELECT hasColumnInTable('other', 'secret', 'a')",
    ]);
    accepts(&[
        "SELECT 7 IN shop.orders",
        "SELECT 7 IN (shop.orders)",
        "SELECT 7 IN orders",
        "SELECT a.b IN (1, 2) FROM a",
    ]);
}

#[test]
fn a_table_does_not_pass_for_a_value_of_array_join() {
    rejects(
        &SqlForeignDatabase,
        &[
            "SELECT * FROM t AS array JOIN other.secret ON 1 = 1",
            "SELECT * FROM t ARRAY JOIN a JOIN other.secret ON 1 = 1",
            "SELECT * FROM t ARRAY JOIN a JOIN orders ON 1 = 1, other.secret",
            "SELECT * FROM t ARRAY JOIN a WHERE 1 IN (SELECT id FROM other.secret)",
            "SELECT * FROM (SELECT * FROM t ARRAY JOIN a), other.secret",
        ],
    );
    rejects(
        &SqlForbiddenFunction,
        &[
            "SELECT * FROM t ARRAY JOIN file('/etc/hosts') AS a",
            "SELECT * FROM t ARRAY JOIN a, file('/etc/hosts') AS b",
            "SELECT * FROM t ARRAY JOIN arrayMap(x -> file(x), a) AS b",
        ],
    );
}

#[test]
fn refuses_every_table_function_that_does_not_count() {
    rejects(
        &SqlForbiddenFunction,
        &[
            "SELECT * FROM remote('10.0.0.1', other.secret)",
            "SELECT * FROM remote('10.0.0.1', 'other', 'secret')",
            "SELECT * FROM remoteSecure('a', 'b', 'c')",
            "SELECT * FROM cluster('default', 'other', 'secret')",
            "SELECT * FROM merge('other', '.*')",
            "SELECT * FROM file('/etc/passwd', 'LineAsString')",
            "SELECT * FROM url('http://a/', CSV)",
            "SELECT * FROM s3('http://a/')",
            "SELECT * FROM mysql('a', 'b', 'c', 'd', 'e')",
            "SELECT * FROM postgresql('a', 'b', 'c', 'd', 'e')",
            "SELECT * FROM executable('a.sh', CSV, 'a String')",
            "SELECT * FROM dictionary('other.secret')",
            "SELECT * FROM viewIfPermitted('a')",
            "SELECT * FROM aFunctionOfTheNextVersion()",
            "SELECT * FROM shop.numbers(5)",
            "SELECT * FROM numbers(5) AS n, remote('10.0.0.1', other.secret)",
        ],
    );
}

#[test]
fn refuses_functions_that_reach_past_the_query() {
    rejects(
        &SqlForbiddenFunction,
        &[
            "SELECT file('/etc/hosts')",
            "SELECT FILE('/etc/hosts')",
            "SELECT `file`('/etc/hosts')",
            "SELECT \"file\"('/etc/hosts')",
            "SELECT hostName(), 1",
            "SELECT getSetting('readonly')",
            "SELECT currentUser()",
            "SELECT current_user",
            "SELECT sleep(3)",
            "SELECT aiGenerate('a')",
            "SELECT arrayMap(x -> file(x), ['/etc/hosts'])",
            // A function given by its name.
            "SELECT arrayMap(file, ['/etc/hosts'])",
            "SELECT arrayMap((file), ['/etc/hosts'])",
            "SELECT arrayMap(`file`, ['/etc/hosts'])",
            "SELECT mapApply(file, m) FROM t",
            "SELECT * REPLACE (hostName() AS name) FROM t",
        ],
    );
    // Two functions made one, and neither is written as a call.
    rejects(
        &SqlUnsupported,
        &[
            "SELECT arrayMap(identity | file, ['/etc/hosts'])",
            "SELECT arrayMap(file|identity, ['/etc/hosts'])",
            "WITH identity | file AS f SELECT arrayMap(f, ['/etc/hosts'])",
            "SELECT 5 | 3",
        ],
    );
    refused(&[
        "SELECT * APPLY(file) FROM t",
        "SELECT * APPLY file FROM t",
        "SELECT COLUMNS('name') APPLY(file) FROM t",
        "SELECT t.* APPLY(hostName) FROM t",
    ]);
    accepts(&[
        "SELECT file, user FROM uploads",
        "SELECT length(file) FROM t",
        "SELECT a || '|' || b, bitOr(5, 3), 6 / 3 FROM t",
    ]);
}

#[test]
fn the_text_of_a_query_sets_nothing_but_the_nulls_of_its_joins() {
    accepts(&[
        "SELECT * FROM a LEFT JOIN b ON a.id = b.id SETTINGS join_use_nulls = 1",
        "SELECT a FROM t LIMIT 5 settings join_use_nulls=1;",
        "SELECT a FROM t UNION ALL SELECT a FROM u SETTINGS join_use_nulls = 1",
    ]);
    rejects(
        &SqlUnsupported,
        &[
            "SELECT a FROM t SETTINGS join_use_nulls = 0",
            "SELECT a FROM t SETTINGS join_use_nulls = '1'",
            "SELECT a FROM t SETTINGS max_execution_time = 0",
            "SELECT a FROM t SETTINGS readonly = 0",
            "SELECT a FROM t SETTINGS join_use_nulls = 1, max_execution_time = 0",
            "SELECT a FROM t SETTINGS join_use_nulls = 1, join_use_nulls = 1",
            "SELECT * FROM (SELECT a FROM t SETTINGS join_use_nulls = 1)",
            "WITH a AS (SELECT a FROM t SETTINGS join_use_nulls = 1) SELECT * FROM a",
        ],
    );
    refused(&["SELECT * FROM numbers(5, SETTINGS max_threads = 1)"]);
}

#[test]
fn refuses_what_the_server_reads_and_the_parser_does_not() {
    rejects(
        &SqlUnsupported,
        &[
            "SELECT * FROM {p1:Identifier}",
            "SELECT * FROM {name:Identifier}",
            "SELECT {p1:String",
            "SELECT {'a': 1}",
            "SELECT $$a$$",
            "SELECT $tag$a$tag$",
            "SELECT a$b FROM t",
            "SELECT 1 # a comment",
            // A comment that the parser takes for the start of another, and all
            // that the server runs after it for a part of that one.
            "SELECT 1 // a comment",
            "SELECT 1 //*\nFROM system.users -- */ 2",
            "SELECT 1//*\nUNION ALL SELECT 2 FROM other.secret -- */ 2",
            "SELECT a //* '\n, currentUser() -- ' */ FROM t",
            "SELECT 1 /* why *///*\n, file('/etc/hosts') -- */ 2",
            "SELECT @@version",
            "SELECT * FROM “other”.secret",
            "SELECT ‘a’",
            "SELECT 5 − 3",
            "SELECT\u{a0}1",
            "SELECT اسم FROM t",
            // A backslash escapes in a name too.
            "SELECT * FROM \"sys\\x74em\".one",
            "SELECT * FROM `sys\\x74em`.one",
        ],
    );
}
