//! What a ClickHouse column holds, from the name of its type.

use crate::http::rows::Kind;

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
        "FixedString" => Kind::Padded('\0'),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::EngineError;
    use crate::executor::{Format, Sink};
    use crate::http::rows::{Row, Rows};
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
            ("FixedString(4)", Kind::Padded('\0')),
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
        let kinds = vec![kind(type_name)];
        let mut rows = Rows::new(&["c".to_owned()], kinds, limits, Sink::Buffer(format), None)?;
        assert!(rows.write(&Row::Whole(format!("[{value}]").into()))?);
        let text = String::from_utf8(rows.finish().output.chunks.concat()).unwrap();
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
