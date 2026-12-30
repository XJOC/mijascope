//! What a column of Trino or Presto holds, from the name of its type.

use std::borrow::Cow;

use crate::http::rows::Kind;

pub(super) fn kind(type_name: &str) -> Kind {
    match described(type_name).as_ref() {
        "tinyint" | "smallint" | "integer" | "bigint" => Kind::Integer,
        "decimal" => Kind::Digits,
        "real" | "double" => Kind::Float,
        "date" => Kind::Date,
        "timestamp" => Kind::DateTime,
        "timestamp with time zone" => Kind::Zoned,
        "time" => Kind::Time,
        "char" => Kind::Padded(' '),
        "array" | "map" | "row" => Kind::Nested,
        _ => Kind::Other,
    }
}

/// The type of a column as the catalog lists it, without its size and what it
/// is made of: `timestamp(6) with time zone` is a `timestamp with time zone`.
pub(super) fn described(type_name: &str) -> Cow<'_, str> {
    let Some((name, rest)) = type_name.split_once('(') else {
        return Cow::Borrowed(type_name);
    };
    match rest.rsplit_once(')') {
        Some((_, zone)) if !zone.is_empty() => Cow::Owned(format!("{name}{zone}")),
        _ => Cow::Borrowed(name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::executor::{Format, Sink};
    use crate::http::rows::{Row, Rows};
    use crate::limits::Limits;

    /// Of each type, what the two servers send and what a page and a file get of it.
    const TYPES: &[(&str, &str, &str, &str)] = &[
        ("boolean", "true", "true", "true"),
        (
            "bigint",
            "9223372036854775807",
            r#""9223372036854775807""#,
            "9223372036854775807",
        ),
        ("decimal(4, 2)", r#""47.10""#, r#""47.10""#, "47.10"),
        ("double", "80.0", "80", "80"),
        ("double", "1.5E7", "15000000", "15000000"),
        ("real", "0.1", "0.1", "0.1"),
        ("date", r#""2024-05-06""#, r#""2024-05-06""#, "2024-05-06"),
        (
            "timestamp(6)",
            r#""2024-05-06 07:08:09.500000""#,
            r#""2024-05-06T07:08:09.500000""#,
            "2024-05-06 07:08:09.500000",
        ),
        (
            "timestamp",
            r#""2024-05-06 07:08:09.000""#,
            r#""2024-05-06T07:08:09""#,
            "2024-05-06 07:08:09",
        ),
        (
            "timestamp(3) with time zone",
            r#""2024-05-06 04:08:09.000 UTC""#,
            r#""2024-05-06T04:08:09Z""#,
            "2024-05-06 04:08:09+00",
        ),
        ("time", r#""07:08:09.000""#, r#""07:08:09""#, "07:08:09"),
        ("char(5)", r#""ab   ""#, r#""ab""#, "ab"),
        ("varchar(5)", r#""ab ""#, r#""ab ""#, "ab "),
        ("varbinary", r#""3q2+7w==""#, r#""3q2+7w==""#, "3q2+7w=="),
        ("uuid", r#""12151fd2""#, r#""12151fd2""#, "12151fd2"),
        ("json", r#""{\"a\":1}""#, r#""{\"a\":1}""#, r#""{""a"":1}""#),
        (
            "array(integer)",
            "[1,null,3]",
            r#""[1,null,3]""#,
            r#""[1,null,3]""#,
        ),
        (
            "row(x bigint, y varchar)",
            r#"[1,"a"]"#,
            r#""[1,\"a\"]""#,
            r#""[1,""a""]""#,
        ),
        // Presto writes these as a text over several lines.
        (
            "array(integer)",
            r#""[ 1, null, 3 ]""#,
            r#""[1,null,3]""#,
            r#""[1,null,3]""#,
        ),
        (
            "map(varchar(1),integer)",
            r#""{\n  \"a b\" : 2\n}""#,
            r#""{\"a b\":2}""#,
            r#""{""a b"":2}""#,
        ),
        ("bigint", "null", "null", ""),
    ];

    #[test]
    fn every_type_is_written_as_on_the_other_engines() {
        for &(type_name, sent, as_json, as_csv) in TYPES {
            let written = |format| {
                let names = ["a".to_owned()];
                let kinds = vec![kind(type_name)];
                let limits = Limits {
                    max_rows: 1,
                    max_bytes: 1000,
                };
                let mut rows =
                    Rows::new(&names, kinds, limits, Sink::Buffer(format), None).unwrap();
                rows.write(&Row::Whole(format!("[{sent}]").into())).unwrap();
                String::from_utf8(rows.finish().output.chunks.concat()).unwrap()
            };
            let json = written(Format::Json);
            let expected = format!(r#""rows":[[{as_json}]]"#);
            assert!(json.contains(&expected), "{type_name}: {json}");
            let csv = written(Format::Csv);
            assert_eq!(csv.lines().nth(1), Some(as_csv), "{type_name}");
        }
    }
}
