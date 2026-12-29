//! One condition of the rows behind a mark: those whose cell reads as the
//! pressed value does. The value is the text of the cell the page drew, and
//! the page does not always spell a cell as its database does: 1 is drawn
//! `true`, a time gets a `T`, 80.0 is 80. Such a value is compared in both
//! spellings, so a column that holds the words themselves still answers.

use std::net::IpAddr;

use crate::dialect::marker;
use crate::source::SourceKind;
use crate::sqlite::types::is_time;
use crate::template::{BindValue, is_valid_date};

/// `column` is quoted already. Each marker written adds one value to `binds`.
pub(super) fn condition(
    column: &str,
    value: &str,
    kind: SourceKind,
    binds: &mut Vec<BindValue>,
) -> String {
    let bind = |value| {
        let marker = marker(kind, binds.len());
        binds.push(value);
        marker
    };
    match kind {
        SourceKind::MySql => mysql(column, value, bind),
        SourceKind::Postgres => postgres(column, value, bind),
        SourceKind::Sqlite => sqlite(column, value, bind),
    }
}

/// To a number, the word `true` is 0, so a column of numbers is asked whether
/// it is zero; only `COERCIBILITY` tells one from a column of text. A FLOAT
/// does not equal its own digits, nor a JSON document its text, so these are
/// compared as printed too. Any other value stays one plain comparison, which
/// an index can serve.
fn mysql(column: &str, value: &str, mut bind: impl FnMut(BindValue) -> String) -> String {
    let mut marker = || bind(BindValue::Text(value.to_owned()));
    let equal = format!("{column} = {}", marker());
    let as_number = match value {
        "true" => Some("<> 0"),
        "false" => Some("= 0"),
        _ => None,
    };
    let fraction = value.contains('.') && value.parse::<f64>().is_ok();
    if as_number.is_none() && !fraction && !value.starts_with(['"', '[', '{']) {
        return equal;
    }
    let printed = format!(
        "({equal} OR CAST({column} AS CHAR) = CAST({} AS BINARY))",
        marker()
    );
    match as_number {
        Some(as_number) => format!(
            "CASE COERCIBILITY({column}) WHEN COERCIBILITY(0) THEN {column} {as_number} \
             ELSE {printed} END"
        ),
        None => printed,
    }
}

/// PostgreSQL declares the bound text as `text` and does not compare it with a
/// number or a date, so the column is cast to text. The cast drops the blanks
/// that fill a `char(n)`, which `concat` keeps. A time and an address are also
/// compared with what the server itself would write for them.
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
    } else {
        return format!("{text} = {marker}");
    };
    format!("{text} IN ({marker}, CAST(CAST({marker} AS {stored_as}) AS text))")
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
    fn mysql_compares_a_fraction_and_a_document_as_printed_too() {
        for value in ["0.1", "-47.10", "\"paid\"", "[1, 2]", "{\"a\": 1}"] {
            let (sql, binds) = on(SourceKind::MySql, value);
            assert_eq!(
                sql, "(c = ? OR CAST(c AS CHAR) = CAST(? AS BINARY))",
                "{value}"
            );
            assert_eq!(binds, [text(value), text(value)]);
        }
        for value in ["3", "1.2.3", "True", "", "2024-05-06T07:08:09.5", "الرياض"] {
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
