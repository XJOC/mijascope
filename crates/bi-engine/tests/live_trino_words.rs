//! What people write in the words of Trino and Presto: that the guard lets it
//! through, and that the server reads it as it was typed.
#![cfg(feature = "live-trino")]

#[cfg(test)]
mod trino_support;

use bi_engine::EngineError;
use bi_engine::source::SourceKind;
use serde_json::{Value, json};
use trino_support::{kind, rows, run};

async fn answers(queries: &[(&str, Value)]) {
    for (sql, expected) in queries {
        let execution = run(sql).await;
        assert_eq!(&rows(&execution), expected, "{sql}");
    }
}

#[tokio::test]
async fn a_list_becomes_rows() {
    answers(&[
        (
            "SELECT * FROM UNNEST(ARRAY['a', 'b']) WITH ORDINALITY AS t (word, place) ORDER BY 2",
            json!([["a", 1], ["b", 2]]),
        ),
        (
            "SELECT m.id, part FROM marks m CROSS JOIN UNNEST(m.list) AS u (part) \
             WHERE m.id < 3 ORDER BY 1, 2",
            json!([[1, "a"], [1, "b\"c"], [2, "a"]]),
        ),
        (
            "SELECT * FROM UNNEST(sequence(DATE '2024-02-28', DATE '2024-03-01')) t (day) ORDER BY 1",
            json!([["2024-02-28"], ["2024-02-29"], ["2024-03-01"]]),
        ),
        (
            "SELECT sum(n) FROM TABLE(sequence(start => 1, stop => 4)) AS t (n)",
            json!([[10]]),
        ),
        (
            "SELECT transform(ARRAY[1, 2], x -> x + 1), reduce(ARRAY[1, 2], 0, (s, x) -> s + x, s -> s), \
             element_at(MAP(ARRAY['a'], ARRAY[1]), 'a'), ARRAY[1, 2][2]",
            json!([["[2,3]", 3, 1, 2]]),
        ),
    ])
    .await;
}

#[tokio::test]
async fn groups_and_windows_have_words_of_their_own() {
    answers(&[
        (
            "SELECT customer_id, count(*) FROM orders WHERE customer_id < 3 \
             GROUP BY ROLLUP (customer_id) ORDER BY 1 NULLS LAST",
            json!([[1, 10], [2, 10], [null, 20]]),
        ),
        (
            "SELECT count(*) FILTER (WHERE id > 90), max_by(note, id), approx_distinct(customer_id), \
             array_agg(id ORDER BY id DESC) FILTER (WHERE id < 4) FROM orders",
            json!([[10, "50% off", 10, "[3,2,1]"]]),
        ),
        (
            "SELECT id, sum(id) OVER w FROM orders WHERE id < 4 WINDOW w AS (ORDER BY id) ORDER BY id",
            json!([[1, 1], [2, 3], [3, 6]]),
        ),
        (
            "SELECT id, lag(id, 1, 0) OVER (ORDER BY id) FROM orders ORDER BY id DESC FETCH FIRST 1 ROWS ONLY",
            json!([[100, 99]]),
        ),
    ])
    .await;
}

#[tokio::test]
async fn days_and_documents_are_read() {
    answers(&[
        (
            "SELECT date_trunc('month', c_date), c_date + INTERVAL '1' DAY, \
             date_diff('day', DATE '2024-01-01', c_date), date_format(c_stamp, '%Y-%m'), \
             EXTRACT(YEAR FROM c_stamp) FROM types WHERE id = 1",
            json!([["2024-02-01", "2024-03-01", 59, "2024-05", 2024]]),
        ),
        (
            "SELECT TIMESTAMP '2024-01-01 00:00:00 UTC' AT TIME ZONE 'Asia/Riyadh'",
            json!([["2024-01-01 03:00:00 Asia/Riyadh"]]),
        ),
        (
            "SELECT json_extract_scalar(c_json, '$.a[1]'), json_format(c_json), \
             CAST(c_row AS row(p integer, q varchar)).q, c_map['k'] FROM types WHERE id = 1",
            json!([["ب", "{\"a\":[1,\"ب\"]}", "a", 1]]),
        ),
        (
            "SELECT IF(id > 1, 'a', 'b'), COALESCE(c_text, '-'), TRY(id / 0), TRY_CAST(c_varchar AS integer), \
             c_int IS DISTINCT FROM 1 FROM types ORDER BY id",
            json!([["b", "مرحبا بالعالم", null, null, true], ["a", "-", null, null, true]]),
        ),
    ])
    .await;
}

/// What Presto has no word for.
#[tokio::test]
async fn the_words_of_trino_alone() {
    let queries = [
        (
            "SELECT listagg(CAST(id AS varchar), ',') WITHIN GROUP (ORDER BY id) FROM orders WHERE id < 4",
            json!([["1,2,3"]]),
        ),
        (
            "SELECT trim(BOTH ' ' FROM ' a '), json_value('{\"a\": 1}', 'lax $.a')",
            json!([["a", "1"]]),
        ),
    ];
    if kind() == SourceKind::Trino {
        answers(&queries).await;
        return;
    }
    for (sql, _) in &queries {
        assert_eq!(
            run(sql).await.error,
            Some(EngineError::QueryFailed),
            "{sql}"
        );
    }
}
