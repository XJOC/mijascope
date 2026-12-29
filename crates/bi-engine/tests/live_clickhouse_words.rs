//! What people write in ClickHouse's own words. The guard judges a query that
//! it has reworded for its parser, and the server runs the one that was typed.
#![cfg(feature = "live-clickhouse")]

#[cfg(test)]
mod clickhouse_support;

use clickhouse_support::{rows, run};
use serde_json::{Value, json};

async fn answers(queries: &[(&str, Value)]) {
    for (sql, expected) in queries {
        let execution = run(sql).await;
        assert_eq!(&rows(&execution), expected, "{sql}");
    }
}

#[tokio::test]
async fn joins_say_which_of_the_rows_they_take() {
    answers(&[
        (
            "SELECT count() FROM customers AS c LEFT JOIN orders AS o ON o.customer_id = c.id",
            json!([[100]]),
        ),
        (
            "SELECT count() FROM customers AS c ANY LEFT JOIN orders AS o ON o.customer_id = c.id",
            json!([[10]]),
        ),
        (
            "SELECT count() FROM customers AS c LEFT ANY JOIN orders AS o ON o.customer_id = c.id",
            json!([[10]]),
        ),
        (
            "SELECT count() FROM orders AS o ANTI LEFT JOIN customers AS c ON c.id = o.id",
            json!([[90]]),
        ),
        (
            "SELECT count() FROM orders AS o GLOBAL ANY LEFT JOIN customers AS c USING id",
            json!([[100]]),
        ),
        (
            "SELECT c.id, o.id FROM customers AS c ASOF JOIN orders AS o \
             ON o.customer_id = c.id AND o.id <= c.id * 10 WHERE c.id <= 3 ORDER BY c.id",
            json!([[1, 10], [2, 11], [3, 22]]),
        ),
    ])
    .await;
}

#[tokio::test]
async fn a_final_table_shows_the_last_of_its_rows() {
    answers(&[
        ("SELECT count() FROM versions FINAL", json!([[2]])),
        (
            "SELECT v.id, v.price FROM versions AS v FINAL ORDER BY v.id",
            json!([[1, 15], [2, 20]]),
        ),
        (
            "SELECT v.id, w.price FROM versions v FINAL JOIN shop.versions w FINAL \
             ON w.id = v.id ORDER BY v.id",
            json!([[1, 15], [2, 20]]),
        ),
    ])
    .await;
}

#[tokio::test]
async fn a_list_becomes_rows() {
    answers(&[
        (
            "SELECT kind, amount FROM customers ARRAY JOIN ['id', 'ten'] AS kind, \
             [id, 10] AS amount WHERE id = 3 ORDER BY kind",
            json!([["id", 3], ["ten", 10]]),
        ),
        (
            "SELECT id, part, place FROM marks LEFT ARRAY JOIN list AS part, \
             arrayEnumerate(list) AS place WHERE id IN (1, 3) ORDER BY id, place",
            json!([[1, "a", 1], [1, "b\"c", 2], [3, "", 0]]),
        ),
    ])
    .await;
}

#[tokio::test]
async fn limits_filters_and_values_have_words_of_their_own() {
    answers(&[
        (
            "SELECT customer_id, id FROM orders ORDER BY customer_id, id \
             LIMIT 1 BY customer_id LIMIT 2",
            json!([[1, 10], [2, 1]]),
        ),
        (
            "SELECT customer_id, id FROM orders ORDER BY customer_id, id \
             LIMIT 1 BY customer_id LIMIT 2 OFFSET 1",
            json!([[2, 1], [3, 2]]),
        ),
        (
            "SELECT count() FILTER (WHERE id > 90), sum(id) FILTER(WHERE id <= 2) FROM orders",
            json!([[10, 3]]),
        ),
        (
            "SELECT toDate('2024-03-01') - INTERVAL '1 day', toDate('2024-03-01') - INTERVAL 1 DAY",
            json!([["2024-02-29", "2024-02-29"]]),
        ),
        (
            "WITH 3 AS least, (SELECT max(id) FROM customers) AS most \
             SELECT count(), any(most) FROM customers WHERE id > least",
            json!([[7, 10]]),
        ),
        (
            "SELECT name FROM customers ORDER BY name DESC COLLATE 'ar' LIMIT 2",
            json!([["عميل 9"], ["عميل 8"]]),
        ),
        // The line of the totals is none of the rows.
        (
            "SELECT customer_id, count() FROM orders WHERE customer_id <= 2 \
             GROUP BY customer_id WITH TOTALS ORDER BY customer_id",
            json!([[1, 10], [2, 10]]),
        ),
    ])
    .await;
}
