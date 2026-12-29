//! What a ClickHouse column holds, from the name of its type, and each value
//! of a row as a `Cell` that borrows the line it stands in.
//!
//! A row is a JSON array, so a value tells by itself whether it is NULL, a yes
//! or no, a text or a nested value. The type adds what JSON has no shape for:
//! a date, the exact digits of a decimal, and the NUL bytes that fill up a
//! `FixedString`.

use serde_json::value::RawValue;

use crate::EngineError;
use crate::executor::{Format, Writer};
use crate::limits::Cell;
use crate::moment::datetime;
use crate::template::is_valid_date;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    /// Of up to 64 bits.
    Integer,
    /// A decimal, or an integer of more than 64 bits: the digits are the value.
    Digits,
    Float,
    Date,
    DateTime,
    FixedString,
    /// Text, a nested value, and any type newer than this table.
    Other,
}

pub(crate) fn kind(type_name: &str) -> Kind {
    match family(values(type_name).0) {
        "Int8" | "Int16" | "Int32" | "Int64" | "UInt8" | "UInt16" | "UInt32" | "UInt64" => {
            Kind::Integer
        }
        "Int128" | "Int256" | "Int512" | "UInt128" | "UInt256" | "UInt512" | "Decimal" => {
            Kind::Digits
        }
        "Float32" | "Float64" | "BFloat16" => Kind::Float,
        "Date" | "Date32" => Kind::Date,
        "DateTime" | "DateTime64" => Kind::DateTime,
        "FixedString" => Kind::FixedString,
        _ => Kind::Other,
    }
}

/// The type of a column as the catalog lists it, without its size, its zone or
/// its members, and whether a value may be NULL.
pub(crate) fn described(type_name: &str) -> (&str, bool) {
    let (values, nullable) = values(type_name);
    (family(values), nullable)
}

fn family(type_name: &str) -> &str {
    type_name.split('(').next().unwrap_or(type_name)
}

/// The type of the values themselves. `LowCardinality` and
/// `SimpleAggregateFunction` only say how the server keeps them.
fn values(mut type_name: &str) -> (&str, bool) {
    let mut nullable = false;
    loop {
        let inside = if let Some(inside) = type_name.strip_prefix("Nullable(") {
            nullable = true;
            inside
        } else if let Some(inside) = type_name.strip_prefix("LowCardinality(") {
            inside
        } else if let Some(inside) = type_name
            .strip_prefix("SimpleAggregateFunction(")
            .and_then(after_function)
        {
            inside
        } else {
            return (type_name, nullable);
        };
        type_name = inside.strip_suffix(')').unwrap_or(inside);
    }
}

/// `sum, UInt64)` without the function, which may have arguments of its own.
fn after_function(arguments: &str) -> Option<&str> {
    let mut depth = 0;
    let comma = arguments.find(|c| {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        c == ',' && depth == 0
    })?;
    arguments.get(comma + 1..).map(str::trim_start)
}

/// Writes the cells of one row. A value that is not what its column's type
/// says fails the query rather than writing a wrong cell.
pub(crate) fn write_cells(
    line: &str,
    kinds: &[Kind],
    format: Format,
    writer: &mut Writer<'_>,
) -> Result<(), EngineError> {
    let row: Option<Vec<&RawValue>> = serde_json::from_str(line).ok();
    let row = row.filter(|row| row.len() == kinds.len());
    let written = row.and_then(|row| {
        row.iter().zip(kinds).try_for_each(|(value, kind)| {
            with_cell(value.get(), *kind, format, |cell| writer.cell(cell))
        })
    });
    written.ok_or_else(|| {
        tracing::warn!("a row could not be read");
        EngineError::ColumnUnreadable
    })
}

/// Reads one JSON value and hands the cell to `write`.
fn with_cell<R>(
    value: &str,
    kind: Kind,
    format: Format,
    write: impl FnOnce(Cell<'_>) -> R,
) -> Option<R> {
    let unescaped: String;
    let mut buf = String::new();
    let cell = match value.as_bytes().first()? {
        b'n' => Cell::Null,
        b't' => Cell::Bool(true),
        b'f' => Cell::Bool(false),
        b'[' | b'{' => Cell::Text(value),
        b'"' => {
            // Only a text with an escape in it is copied.
            let text = match serde_json::from_str(value) {
                Ok(borrowed) => borrowed,
                Err(_) => {
                    unescaped = serde_json::from_str(value).ok()?;
                    unescaped.as_str()
                }
            };
            text_cell(text, kind, format, &mut buf)?
        }
        _ => number(value, kind)?,
    };
    Some(write(cell))
}

fn text_cell<'c>(
    text: &'c str,
    kind: Kind,
    format: Format,
    buf: &'c mut String,
) -> Option<Cell<'c>> {
    Some(match kind {
        // An account may have its numbers put in quotes, and `nan` with them.
        Kind::Integer | Kind::Digits | Kind::Float => number(text, kind)?,
        Kind::Date if is_valid_date(text) => Cell::Date(text),
        Kind::DateTime => {
            let text = without_zero_fraction(text);
            datetime(text, format, buf).map_or(Cell::Text(text), Cell::DateTime)
        }
        Kind::FixedString => Cell::Text(text.trim_end_matches('\0')),
        _ => Cell::Text(text),
    })
}

/// A `DateTime64` writes its fraction even when it is zero, and MySQL does not.
fn without_zero_fraction(text: &str) -> &str {
    match text.split_once('.') {
        Some((whole, fraction)) if fraction.bytes().all(|digit| digit == b'0') => whole,
        _ => text,
    }
}

fn number(digits: &str, kind: Kind) -> Option<Cell<'_>> {
    let float = || digits.parse().ok().map(Cell::Float);
    match kind {
        Kind::Digits => Some(Cell::Decimal(digits)),
        Kind::Float => float(),
        _ => {
            let integer = digits.parse().map(Cell::Int);
            let integer = integer.or_else(|_| digits.parse().map(Cell::UInt));
            integer.ok().or_else(|| any_number(digits))
        }
    }
}

/// A `Dynamic` or a `Variant` may hold any number. The digits that a float would
/// not give back are of a decimal, or of an integer of more than 64 bits.
fn any_number(digits: &str) -> Option<Cell<'_>> {
    let number: f64 = digits.parse().ok()?;
    let is_float = digits.contains('e') || (digits.contains('.') && number.to_string() == digits);
    Some(if is_float {
        Cell::Float(number)
    } else {
        Cell::Decimal(digits)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::executor::Sink;
    use crate::limits::Limits;

    #[test]
    fn a_type_is_read_through_what_wraps_it() {
        for (type_name, expected) in [
            ("UInt64", Kind::Integer),
            ("Nullable(Int8)", Kind::Integer),
            ("UInt256", Kind::Digits),
            ("Decimal(10, 2)", Kind::Digits),
            ("LowCardinality(Nullable(String))", Kind::Other),
            ("Nullable(DateTime64(3, 'Asia/Riyadh'))", Kind::DateTime),
            ("SimpleAggregateFunction(sum, UInt64)", Kind::Integer),
            (
                "SimpleAggregateFunction(anyLast, Nullable(Date32))",
                Kind::Date,
            ),
            (
                "SimpleAggregateFunction(groupUniqArrayArray(10, 2), Array(Float64))",
                Kind::Other,
            ),
            ("FixedString(4)", Kind::FixedString),
            ("BFloat16", Kind::Float),
            ("Array(UInt8)", Kind::Other),
            ("IntervalDay", Kind::Other),
            ("Nullable(Nothing)", Kind::Other),
            ("SomethingNew(1)", Kind::Other),
        ] {
            assert_eq!(kind(type_name), expected, "{type_name}");
        }
    }

    #[test]
    fn the_catalog_lists_a_type_without_its_details() {
        for (type_name, expected) in [
            ("LowCardinality(Nullable(String))", ("String", true)),
            ("Enum8('new' = 1, 'a(b' = 2)", ("Enum8", false)),
            ("Array(Nullable(String))", ("Array", false)),
            ("DateTime('UTC')", ("DateTime", false)),
            (
                "SimpleAggregateFunction(max, Decimal(20, 4))",
                ("Decimal", false),
            ),
            ("JSON(a.b UInt32)", ("JSON", false)),
        ] {
            assert_eq!(described(type_name), expected, "{type_name}");
        }
    }

    /// The row of one column, as JSON.
    fn row(type_name: &str, value: &str, format: Format) -> Result<String, EngineError> {
        let limits = Limits {
            max_rows: 10,
            max_bytes: 1 << 16,
        };
        let mut writer = Sink::Buffer(format).writer(limits, ["c"])?;
        assert!(writer.begin_row());
        write_cells(
            &format!("[{value}]"),
            &[kind(type_name)],
            format,
            &mut writer,
        )?;
        assert!(writer.end_row());
        let text = String::from_utf8(writer.finish().chunks.concat()).unwrap();
        let (_, rows) = text.split_once("\"rows\":[[").unwrap_or(("", &text));
        Ok(rows
            .split_once("]],")
            .map_or(rows, |(cell, _)| cell)
            .to_owned())
    }

    fn json(type_name: &str, value: &str) -> String {
        row(type_name, value, Format::Json).unwrap()
    }

    #[test]
    fn every_common_type_becomes_its_cell() {
        for (type_name, value, expected) in [
            ("Int64", "-9223372036854775808", "\"-9223372036854775808\""),
            ("UInt64", "18446744073709551615", "\"18446744073709551615\""),
            (
                "UInt64",
                "\"18446744073709551615\"",
                "\"18446744073709551615\"",
            ),
            ("UInt8", "7", "7"),
            ("Int256", "-5", "\"-5\""),
            ("Decimal(10, 2)", "47.10", "\"47.10\""),
            ("Float64", "3.5", "3.5"),
            ("Float32", "0.1", "0.1"),
            ("Float64", "null", "null"),
            ("Float64", "\"nan\"", "null"),
            ("Bool", "true", "true"),
            ("Nullable(Bool)", "false", "false"),
            ("Nullable(String)", "null", "null"),
            ("String", "\"مرحبا\"", "\"مرحبا\""),
            ("String", r#""a\/b\n\u0000\"c\"""#, r#""a/b\n\u0000\"c\"""#),
            ("FixedString(4)", r#""ab\u0000\u0000""#, "\"ab\""),
            ("Enum8('new' = 1)", "\"new\"", "\"new\""),
            ("UUID", "\"a0eebc99\"", "\"a0eebc99\""),
            ("Date", "\"2024-02-29\"", "\"2024-02-29\""),
            ("Date32", "\"1925-01-01\"", "\"1925-01-01\""),
            (
                "Array(String)",
                r#"["x", "a\"b"]"#,
                r#""[\"x\", \"a\\\"b\"]""#,
            ),
            ("Map(String, UInt8)", r#"{"k":1}"#, r#""{\"k\":1}""#),
            ("Tuple(UInt8, String)", r#"[1,"a"]"#, r#""[1,\"a\"]""#),
            ("IntervalDay", "3", "3"),
            ("Dynamic", "1.5", "1.5"),
            ("Dynamic", "0.10000000149011612", "0.10000000149011612"),
            ("Dynamic", "1.50", "\"1.50\""),
            ("Dynamic", "1e21", "1000000000000000000000"),
            (
                "Variant(Decimal(38, 2), String)",
                "12345678901234567.89",
                "\"12345678901234567.89\"",
            ),
            (
                "Dynamic",
                "170141183460469231731687303715884105727",
                "\"170141183460469231731687303715884105727\"",
            ),
            ("Dynamic", "\"42\"", "\"42\""),
            ("Time", "\"12:34:56\"", "\"12:34:56\""),
        ] {
            assert_eq!(json(type_name, value), expected, "{type_name} {value}");
        }
    }

    #[test]
    fn a_time_is_spelled_for_the_format_and_without_a_zero_fraction() {
        for (type_name, value, as_json, as_csv) in [
            (
                "DateTime",
                "2024-05-06 07:08:09",
                "2024-05-06T07:08:09",
                "2024-05-06 07:08:09",
            ),
            (
                "DateTime64(3, 'UTC')",
                "2024-05-06 07:08:09.500",
                "2024-05-06T07:08:09.500",
                "2024-05-06 07:08:09.500",
            ),
            (
                "DateTime64(3)",
                "2024-05-06 00:00:00.000",
                "2024-05-06T00:00:00",
                "2024-05-06 00:00:00",
            ),
            // An account that spells its times another way.
            (
                "DateTime",
                "2024-05-06T07:08:09Z",
                "2024-05-06T07:08:09Z",
                "2024-05-06T07:08:09Z",
            ),
        ] {
            let value = format!("\"{value}\"");
            assert_eq!(json(type_name, &value), format!("\"{as_json}\""));
            let csv = row(type_name, &value, Format::Csv).unwrap();
            assert!(csv.trim_end().ends_with(as_csv), "{csv}");
        }
    }

    #[test]
    fn a_value_that_is_not_of_its_type_fails_the_query() {
        for (type_name, value) in [
            ("UInt64", "\"many\""),
            ("Float64", "\"\""),
            ("String", "\"open"),
            ("String", "1, 2"),
            ("String", ""),
        ] {
            let read = row(type_name, value, Format::Json);
            assert_eq!(read, Err(EngineError::ColumnUnreadable), "{value}");
        }
    }
}
