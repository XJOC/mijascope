//! The same for Trino and Presto.

use crate::moment::is_time;
use crate::source::SourceKind;
use crate::template::{BindValue, is_valid_date};
use crate::trino::dialect::{any_text, is_drawn_as};

/// The servers compare no text with a value of another type, so the text of the
/// column is compared, and what it is the text of is asked where the page draws
/// that another way. They settle the type before they read the first row.
pub(super) fn condition(
    column: &str,
    value: &str,
    kind: SourceKind,
    mut bind: impl FnMut(BindValue) -> String,
) -> String {
    let marker = bind(BindValue::Text(value.to_owned()));
    if value.starts_with(['[', '{', '"']) {
        // A nested value, or a text that looks like one.
        return format!(
            "CAST({column} AS json) IN (TRY(json_parse({marker})), CAST({marker} AS json))"
        );
    }
    let text = any_text(column);
    let number = value.parse().ok().filter(|number: &f64| number.is_finite());
    let drawn_another_way = if let Some(written) = written_time(value) {
        // A fraction of zeros is not drawn.
        let written = bind(BindValue::Text(written));
        format!(" OR regexp_replace({text}, '\\.0+( |$)', '$1') = {written}")
    } else if let Some(number) = number {
        // The text of such a number has a point or an exponent, and Trino ends
        // that of a `real` at seven digits. Its `format` writes all of them,
        // and Presto, whose text has them all, does not know it.
        let number = bind(BindValue::Float(number));
        let digits = if kind == SourceKind::Presto {
            text
        } else {
            format!("format('%s', {column})")
        };
        format!(
            " OR (typeof({column}) IN ('double', 'real') \
             AND TRY_CAST({digits} AS double) = {number})"
        )
    } else {
        String::new()
    };
    format!("({}{drawn_another_way})", is_drawn_as(column, &marker))
}

/// What the server writes for a time that the page draws with a `T`, or with its
/// zone right behind it. One drawn as it is written stays as it is.
fn written_time(value: &str) -> Option<String> {
    let Some((day, rest)) = value.split_once(['T', ' ']) else {
        return is_time(value).then(|| value.to_owned());
    };
    let (time, zone) = rest.split_at(rest.find(['Z', '+', '-', ' ']).unwrap_or(rest.len()));
    let zone = match zone.trim_start() {
        "" => String::new(),
        "Z" => " UTC".to_owned(),
        zone => format!(" {zone}"),
    };
    (is_valid_date(day) && is_time(time)).then(|| format!("{day} {time}{zone}"))
}

#[cfg(test)]
mod tests {
    use super::super::condition;
    use crate::source::SourceKind::{self, Presto, Trino};

    /// What the condition on the column `c` asks besides whether its text is the
    /// value. The values stand in the condition, and none is kept beside it.
    fn asked_too(value: &str, kind: SourceKind) -> String {
        let mut binds = Vec::new();
        let sql = condition("c", value, kind, &mut binds);
        assert_eq!(binds, []);
        let sql = sql.replace("TRY_CAST(c AS varchar)", "TEXT");
        let equal = format!(
            "(TEXT =  '{value}'  OR (typeof(c) LIKE 'char(%' AND rtrim(TEXT) =  '{value}' )"
        );
        let rest = sql
            .strip_prefix(&equal)
            .and_then(|sql| sql.strip_suffix(')'));
        rest.unwrap_or_else(|| panic!("{sql}")).to_owned()
    }

    #[test]
    fn a_plain_value_is_compared_with_the_text_of_the_column() {
        for value in [
            "paid",
            "true",
            "2024-05-06",
            "10.0.0.1",
            "الرياض",
            "",
            "inf",
            "NaN",
            "2024-02-30T07:08:09",
            "2024-05-06T25:00:00",
            "07:08:09+03:00",
            "T07:08:09",
            "Total 07:08",
        ] {
            assert_eq!(asked_too(value, Trino), "", "{value}");
        }
    }

    #[test]
    fn a_number_is_compared_as_the_number_it_is_too() {
        for (value, number) in [
            ("80", "80.0"),
            ("0.1", "0.1"),
            ("-47.10", "-47.1"),
            ("1e+21", "1e21"),
        ] {
            for (kind, digits) in [(Trino, "format('%s', c)"), (Presto, "TEXT")] {
                let expected = format!(
                    " OR (typeof(c) IN ('double', 'real') \
                     AND TRY_CAST({digits} AS double) =  ({number}) )"
                );
                assert_eq!(asked_too(value, kind), expected);
            }
        }
    }

    #[test]
    fn a_time_is_compared_with_what_the_server_writes_for_it_too() {
        for (value, written) in [
            ("2024-05-06T07:08:09.5", "2024-05-06 07:08:09.5"),
            ("2024-05-06T04:08:09Z", "2024-05-06 04:08:09 UTC"),
            ("2024-05-06T07:08:09+03:00", "2024-05-06 07:08:09 +03:00"),
            (
                "2024-05-06 07:08:09 Asia/Riyadh",
                "2024-05-06 07:08:09 Asia/Riyadh",
            ),
            ("07:08:09", "07:08:09"),
        ] {
            let expected = format!(" OR regexp_replace(TEXT, '\\.0+( |$)', '$1') =  '{written}' ");
            assert_eq!(asked_too(value, Trino), expected);
        }
    }

    #[test]
    fn a_nested_value_is_compared_as_json() {
        for value in ["[1,2]", "{\"a\":1}", "\"paid\""] {
            let sql = condition("c", value, Trino, &mut Vec::new());
            assert_eq!(
                sql,
                format!(
                    "CAST(c AS json) IN (TRY(json_parse( '{value}' )), CAST( '{value}'  AS json))"
                )
            );
        }
    }
}
