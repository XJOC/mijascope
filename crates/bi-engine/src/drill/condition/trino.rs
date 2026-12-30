//! The same for Trino and Presto.

use crate::moment::is_time;
use crate::template::{BindValue, is_valid_date};

/// The servers compare no text with a value of another type, so the text of the
/// column is compared, and what it is the text of is asked where the page draws
/// that another way. They settle the type before they read the first row.
pub(super) fn condition(
    column: &str,
    value: &str,
    mut bind: impl FnMut(BindValue) -> String,
) -> String {
    let marker = bind(BindValue::Text(value.to_owned()));
    if value.starts_with(['[', '{', '"']) {
        // A nested value, or a text that looks like one.
        return format!(
            "CAST({column} AS json) IN (TRY(json_parse({marker})), CAST({marker} AS json))"
        );
    }
    // A document has no text, and a cast alone would fail on the first.
    let text = format!("TRY_CAST({column} AS varchar)");
    let number = value.parse().ok().filter(|number: &f64| number.is_finite());
    let drawn_another_way = if let Some(written) = written_time(value) {
        // A fraction of zeros is not drawn.
        let written = bind(BindValue::Text(written));
        format!(" OR regexp_replace({text}, '\\.0+( |$)', '$1') = {written}")
    } else if let Some(number) = number {
        // The text of such a number has an exponent on Trino, and a point on both.
        let number = bind(BindValue::Float(number));
        format!(
            " OR (typeof({column}) IN ('double', 'real') AND TRY_CAST({text} AS double) = {number})"
        )
    } else {
        String::new()
    };
    // The blanks that fill a `char` are not drawn either.
    format!(
        "({text} = {marker} OR (typeof({column}) LIKE 'char(%' AND rtrim({text}) = {marker})\
         {drawn_another_way})"
    )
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
    use crate::source::SourceKind::Trino;

    /// What the condition on the column `c` asks besides whether its text is the
    /// value. The values stand in the condition, and none is kept beside it.
    fn asked_too(value: &str) -> String {
        let mut binds = Vec::new();
        let sql = condition("c", value, Trino, &mut binds);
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
            assert_eq!(asked_too(value), "", "{value}");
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
            let expected = format!(
                " OR (typeof(c) IN ('double', 'real') AND TRY_CAST(TEXT AS double) =  ({number}) )"
            );
            assert_eq!(asked_too(value), expected);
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
            assert_eq!(asked_too(value), expected);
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
