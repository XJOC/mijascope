//! What ClickHouse says in words of its own gets through, and whatever stands
//! between the words is judged like the rest.

use super::super::tests::{accepts, rejects};
use crate::EngineError::{SqlForbiddenFunction, SqlForeignDatabase};

/// `{t}` is a table and `{v}` a value.
const FORMS: [&str; 17] = [
    "SELECT * FROM a ANY LEFT JOIN {t} AS y ON a.id = {v}",
    "SELECT * FROM a AS x LEFT ANY JOIN {t} AS y ON x.id = {v}",
    "SELECT * FROM a AS x INNER ALL JOIN {t} AS y ON x.id = {v}",
    "SELECT * FROM a AS x ANTI LEFT JOIN {t} AS y USING id WHERE x.id = {v}",
    "SELECT * FROM a AS x ASOF JOIN {t} AS y ON x.id = y.id AND x.day >= {v}",
    "SELECT * FROM a AS x GLOBAL ANY LEFT JOIN {t} AS y USING id, day WHERE x.id = {v}",
    "SELECT * FROM {t} AS x FINAL WHERE id = {v}",
    "SELECT * FROM {t} AS x FINAL JOIN {t} AS y FINAL ON x.id = {v}",
    "SELECT id FROM {t} LIMIT 1 BY city, {v} LIMIT 10",
    "SELECT id FROM {t} LIMIT 1 BY city LIMIT {v} OFFSET 5",
    "SELECT id FROM (SELECT id FROM {t} LIMIT 1 BY city LIMIT 5, 10) LIMIT 1 BY {v}",
    "SELECT count() FILTER (WHERE id > {v}) FROM {t}",
    "SELECT id FROM {t} WHERE day > now() - INTERVAL '7 day' AND id = {v}",
    "SELECT id FROM {t} ORDER BY name DESC NULLS LAST COLLATE 'ar', {v}, city COLLATE 'ar'",
    "SELECT kind, count FROM {t} ARRAY JOIN ['a', 'b'] AS kind, [views, {v}] AS count",
    "SELECT kind, count FROM {t} AS x ARRAY JOIN x.kinds AS kind, [[1, 2], [{v}]] AS count",
    "SELECT count FROM {t} LEFT ARRAY JOIN [1, {v}] AS count LEFT JOIN {t} AS y USING id",
];

fn with(table: &str, value: &str) -> Vec<String> {
    let fill = |form: &str| form.replace("{t}", table).replace("{v}", value);
    FORMS.map(fill).to_vec()
}

#[test]
fn the_server_s_own_words_are_read() {
    for (table, value) in [
        ("orders", "1"),
        ("shop.orders", "{p1:Int64}"),
        ("orders", "(SELECT max(id) FROM shop.orders)"),
    ] {
        let queries = with(table, value);
        accepts(&queries.iter().map(String::as_str).collect::<Vec<_>>());
    }
}

#[test]
fn what_stands_between_them_is_judged() {
    for (expected, table, value) in [
        (SqlForeignDatabase, "other.secret", "1"),
        (
            SqlForeignDatabase,
            "orders",
            "(SELECT max(id) FROM other.secret)",
        ),
        (SqlForeignDatabase, "orders", "(1 IN other.secret)"),
        (SqlForbiddenFunction, "file('a.csv')", "1"),
        (SqlForbiddenFunction, "orders", "file('/etc/hosts')"),
    ] {
        let queries = with(table, value);
        rejects(
            &expected,
            &queries.iter().map(String::as_str).collect::<Vec<_>>(),
        );
    }
}

#[test]
fn a_final_table_may_have_its_short_name_without_as() {
    accepts(&["SELECT * FROM orders x FINAL JOIN shop.orders y FINAL ON x.id = y.id"]);
    rejects(
        &SqlForeignDatabase,
        &[
            "SELECT * FROM other.secret x FINAL",
            "SELECT * FROM orders x FINAL JOIN other.secret y FINAL ON x.id = y.id",
        ],
    );
}

#[test]
fn each_of_the_words_may_be_a_name() {
    accepts(&[
        "WITH a AS (SELECT 1 AS id FROM t), final AS (SELECT id FROM a) SELECT * FROM final",
        "WITH final AS (SELECT 1 AS id) SELECT final.id FROM t, final",
        "SELECT * FROM t AS final JOIN final AS f ON f.id = final.id",
        "SELECT * FROM shop.t final",
        "SELECT DISTINCT final FROM t WHERE final = 1 GROUP BY final HAVING final > 1 ORDER BY final",
        "SELECT * FROM a JOIN t USING final",
        "SELECT * FROM filter AS f WHERE filter = 1",
        "SELECT any(id), any, all, semi, anti FROM t",
        "SELECT tags[1], [1, 2][1], m['a'], [[1], [2]][1][1] FROM t",
        "SELECT now() - INTERVAL '7' DAY, now() - INTERVAL 7 DAY",
        "SELECT collate, 'ar' FROM t WHERE collate = 'ar' ORDER BY collate",
    ]);
}
