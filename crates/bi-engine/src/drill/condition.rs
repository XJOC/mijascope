//! One condition of the rows behind a mark: those whose cell reads as the
//! pressed value does. The value is the text of the cell the page drew, and
//! the page does not always spell a cell as its database does: 1 is drawn
//! `true`, a time gets a `T`, 80.0 is 80. Such a value is compared in both
//! spellings, so a column that holds the words themselves still answers.

use std::net::IpAddr;

use crate::dialect::bind;
use crate::moment::is_time;
use crate::source::SourceKind;
use crate::template::{BindValue, is_valid_date};

mod clickhouse;
mod trino;

/// `column` is quoted already. Each marker written adds one value to `binds`.
pub(crate) fn condition(
    column: &str,
    value: &str,
    kind: SourceKind,
    binds: &mut Vec<BindValue>,
) -> String {
    let bind = |value| bind(value, kind, binds);
    match kind {
        SourceKind::MySql => mysql(column, value, bind),
        SourceKind::Postgres => postgres(column, value, bind),
        SourceKind::Sqlite => sqlite(column, value, bind),
        SourceKind::ClickHouse => clickhouse::condition(column, value, bind),
        SourceKind::Trino | SourceKind::Presto => trino::condition(column, value, kind, bind),
    }
}

/// To a number, the word `true` is 0, so a column of numbers is asked whether
/// it is zero; only `COERCIBILITY` tells one from a column of text. A JSON
/// document does not equal its text, so it is compared as printed too. Any
/// other value stays a plain comparison, which an index can serve.
fn mysql(column: &str, value: &str, mut bind: impl FnMut(BindValue) -> String) -> String {
    let equal = format!("{column} = {}", bind(BindValue::Text(value.to_owned())));
    if let Some(kept) = as_float(value) {
        // Only a FLOAT differs from its own text, which has six digits. As
        // two texts they could have two collations, which is an error. MySQL
        // writes the value of an equality in place of the column, also inside
        // the cast, and then the two never differ: hence the narrowest range.
        let low = bind(BindValue::Text(kept.next_down().to_string()));
        let high = bind(BindValue::Text(kept.next_up().to_string()));
        return format!(
            "({equal} OR ({column} BETWEEN {low} AND {high} \
             AND {column} <> CAST({column} AS CHAR) + 0))"
        );
    }
    let as_number = match value {
        "true" => Some("<> 0"),
        "false" => Some("= 0"),
        _ if value.starts_with(['"', '[', '{']) => None,
        _ => return equal,
    };
    let printed = format!(
        "({equal} OR CAST({column} AS CHAR) = CAST({} AS BINARY))",
        bind(BindValue::Text(value.to_owned()))
    );
    match as_number {
        Some(as_number) => format!(
            "CASE COERCIBILITY({column}) WHEN COERCIBILITY(0) THEN {column} {as_number} \
             ELSE {printed} END"
        ),
        None => printed,
    }
}

/// What a FLOAT drawn as `value` holds, where that is another number: 0.1 is
/// kept as 0.10000000149011612.
fn as_float(value: &str) -> Option<f64> {
    let number: f64 = value.parse().ok()?;
    let kept: f32 = value.parse().ok()?;
    let drawn_alike = kept.to_string().parse() == Ok(number);
    Some(f64::from(kept)).filter(|kept| drawn_alike && *kept != number)
}

/// PostgreSQL declares the bound text as `text` and does not compare it with a
/// number or a date, so the column is cast to text. The cast drops the blanks
/// that fill a `char(n)`, which `concat` keeps. A time, an address and a very
/// large or small number are also compared with what the server writes for them.
fn postgres(column: &str, value: &str, mut bind: impl FnMut(BindValue) -> String) -> String {
    let marker = bind(BindValue::Text(value.to_owned()));
    let text = if value.ends_with(' ') {
        format!("concat({column})")
    } else {
        format!("CAST({column} AS text)")
    };
    let stored_as = if moment(value).is_some() {
        "timestamp"
    } else if value.strip_suffix('Z').and_then(moment).is_some() {
        "timestamptz"
    } else if value.parse::<IpAddr>().is_ok() {
        "inet"
    } else if let Some(written) = with_exponent(value) {
        return format!("{text} IN ({marker}, {})", bind(BindValue::Text(written)));
    } else {
        return format!("{text} = {marker}");
    };
    format!("{text} IN ({marker}, CAST(CAST({marker} AS {stored_as}) AS text))")
}

/// How PostgreSQL writes a number the page draws digit by digit: a `real` of a
/// million is `1e+06`, and a `double precision` turns to that later.
fn with_exponent(value: &str) -> Option<String> {
    let number: f64 = value.parse().ok()?;
    let short = format!("{number:e}");
    let (digits, exponent) = short.split_once('e')?;
    let exponent: i32 = exponent.parse().ok()?;
    (!(-4..6).contains(&exponent)).then(|| format!("{digits}e{exponent:+03}"))
}

/// The column is cast to text because one the source computes has no type to
/// turn the bound text into the number it holds. SQLite types the value, not
/// the column, so `typeof` says whether a yes or no is stored as a number and
/// whether a number is stored as a real, whose text always has a point.
fn sqlite(column: &str, value: &str, mut bind: impl FnMut(BindValue) -> String) -> String {
    let text = format!("CAST({column} AS TEXT)");
    let marker = bind(BindValue::Text(value.to_owned()));
    if let Some((day, time)) = moment(value) {
        let spaced = bind(BindValue::Text(format!("{day} {time}")));
        return format!("{text} IN ({marker}, {spaced})");
    }
    let stored = match (value, value.parse::<f64>()) {
        ("true", _) => format!("typeof({column}) = 'integer' AND {column} = 1"),
        ("false", _) => format!("typeof({column}) = 'integer' AND {column} = 0"),
        (_, Ok(number)) if number.is_finite() => {
            let number = bind(BindValue::Float(number));
            format!("typeof({column}) = 'real' AND {column} = {number}")
        }
        _ => return format!("{text} = {marker}"),
    };
    format!("({text} = {marker} OR ({stored}))")
}

/// The day and the time of a value every JSON answer spells
/// `2024-05-06T07:08:09.5`, whatever separates them in the database.
fn moment(value: &str) -> Option<(&str, &str)> {
    value
        .split_once('T')
        .filter(|(day, time)| is_valid_date(day) && is_time(time))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(value: &str) -> BindValue {
        BindValue::Text(value.to_owned())
    }

    /// The condition on the column `c` after one bound variable, and the
    /// values it adds.
    fn on(kind: SourceKind, value: &str) -> (String, Vec<BindValue>) {
        let mut binds = vec![BindValue::Int(7)];
        let sql = condition("c", value, kind, &mut binds);
        assert_eq!(binds.remove(0), BindValue::Int(7));
        (sql, binds)
    }

    #[test]
    fn mysql_asks_a_column_of_numbers_whether_it_is_zero() {
        for (value, zero) in [("true", "<> 0"), ("false", "= 0")] {
            let (sql, binds) = on(SourceKind::MySql, value);
            assert_eq!(
                sql,
                format!(
                    "CASE COERCIBILITY(c) WHEN COERCIBILITY(0) THEN c {zero} \
                     ELSE (c = ? OR CAST(c AS CHAR) = CAST(? AS BINARY)) END"
                )
            );
            assert_eq!(binds, [text(value), text(value)]);
        }
    }

    #[test]
    fn mysql_compares_a_document_as_printed_too() {
        for value in ["\"paid\"", "[1, 2]", "{\"a\": 1}"] {
            let (sql, binds) = on(SourceKind::MySql, value);
            assert_eq!(
                sql, "(c = ? OR CAST(c AS CHAR) = CAST(? AS BINARY))",
                "{value}"
            );
            assert_eq!(binds, [text(value), text(value)]);
        }
    }

    #[test]
    fn mysql_compares_a_number_with_what_a_float_keeps_of_it_too() {
        for (value, low, high) in [
            ("0.1", "0.1000000014901161", "0.10000000149011613"),
            ("-47.10", "-47.0999984741211", "-47.09999847412109"),
            ("131072.02", "131072.01562499997", "131072.01562500003"),
            ("123456790", "123456791.99999999", "123456792.00000001"),
        ] {
            let (sql, binds) = on(SourceKind::MySql, value);
            assert_eq!(
                sql, "(c = ? OR (c BETWEEN ? AND ? AND c <> CAST(c AS CHAR) + 0))",
                "{value}"
            );
            assert_eq!(binds, [text(value), text(low), text(high)]);
        }
        for value in [
            "3",
            "1.5",
            "123456.789",
            "123456789",
            "18446744073709551615",
            "1e+300",
            "inf",
            "NaN",
            "1.2.3",
            "True",
            "",
            "2024-05-06T07:08:09.5",
            "الرياض",
        ] {
            let (sql, binds) = on(SourceKind::MySql, value);
            assert_eq!(sql, "c = ?", "{value}");
            assert_eq!(binds, [text(value)]);
        }
    }

    #[test]
    fn postgres_compares_a_time_and_an_address_as_the_server_writes_them_too() {
        for (value, stored_as) in [
            ("2024-05-06T07:08:09.500", "timestamp"),
            ("2024-05-06T04:08:09Z", "timestamptz"),
            ("10.0.0.1", "inet"),
            ("::1", "inet"),
        ] {
            let (sql, binds) = on(SourceKind::Postgres, value);
            assert_eq!(
                sql,
                format!("CAST(c AS text) IN ($2, CAST(CAST($2 AS {stored_as}) AS text))")
            );
            assert_eq!(binds, [text(value)]);
        }
        // A cast the server would refuse fails the whole query.
        for value in [
            "true",
            "3",
            "2024-02-30T07:08:09",
            "0000-01-01T00:00:00",
            "2024-05-06T25:00:00",
            "2024-05-06TZ",
            "10.0.0.1/8",
            "10.0.0.256",
        ] {
            let (sql, _) = on(SourceKind::Postgres, value);
            assert_eq!(sql, "CAST(c AS text) = $2", "{value}");
        }
    }

    #[test]
    fn postgres_writes_a_large_or_small_number_with_an_exponent() {
        for (value, written) in [
            ("1000000", "1e+06"),
            ("-1234567.5", "-1.2345675e+06"),
            ("1000000000000000", "1e+15"),
            ("0.00001", "1e-05"),
            ("1.5e-7", "1.5e-07"),
        ] {
            let (sql, binds) = on(SourceKind::Postgres, value);
            assert_eq!(sql, "CAST(c AS text) IN ($2, $3)", "{value}");
            assert_eq!(binds, [text(value), text(written)]);
        }
        for value in ["0", "999999", "0.0001", "inf", "NaN", "1.2.3"] {
            let (sql, _) = on(SourceKind::Postgres, value);
            assert_eq!(sql, "CAST(c AS text) = $2", "{value}");
        }
    }

    #[test]
    fn postgres_keeps_the_blanks_that_fill_a_char() {
        let (sql, binds) = on(SourceKind::Postgres, "SAR  ");
        assert_eq!(sql, "concat(c) = $2");
        assert_eq!(binds, [text("SAR  ")]);
    }

    #[test]
    fn sqlite_asks_how_the_value_is_stored() {
        for (value, number) in [("true", 1), ("false", 0)] {
            let (sql, binds) = on(SourceKind::Sqlite, value);
            assert_eq!(
                sql,
                format!("(CAST(c AS TEXT) = ? OR (typeof(c) = 'integer' AND c = {number}))")
            );
            assert_eq!(binds, [text(value)]);
        }
        for (value, number) in [("80", 80.0), ("0.1", 0.1), ("1e+21", 1e21)] {
            let (sql, binds) = on(SourceKind::Sqlite, value);
            assert_eq!(
                sql,
                "(CAST(c AS TEXT) = ? OR (typeof(c) = 'real' AND c = ?))"
            );
            assert_eq!(binds, [text(value), BindValue::Float(number)]);
        }
        for (value, spaced) in [
            ("2024-05-06T07:08:09.5", "2024-05-06 07:08:09.5"),
            ("2024-05-06T07:08", "2024-05-06 07:08"),
        ] {
            let (sql, binds) = on(SourceKind::Sqlite, value);
            assert_eq!(sql, "CAST(c AS TEXT) IN (?, ?)");
            assert_eq!(binds, [text(value), text(spaced)]);
        }
        for value in [
            "paid",
            "",
            "inf",
            "NaN",
            "2024-05-06",
            "2024-05-06T07:08:09Z",
        ] {
            let (sql, binds) = on(SourceKind::Sqlite, value);
            assert_eq!(sql, "CAST(c AS TEXT) = ?", "{value}");
            assert_eq!(binds, [text(value)]);
        }
    }
}
