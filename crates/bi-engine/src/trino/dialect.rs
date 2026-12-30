//! What Trino and Presto spell their own way: how the parser is to read their
//! SQL, a value in it, and the names the SQL guard refuses.

use sqlparser::dialect::Dialect;

use crate::template::BindValue;

pub(crate) const DIALECT: TrinoDialect = TrinoDialect;

/// `sqlparser` has no dialect of these servers, and the near ones read what they
/// do not. What is not named here is left as the parser has it for all.
#[derive(Debug)]
pub(crate) struct TrinoDialect;

impl Dialect for TrinoDialect {
    fn is_delimited_identifier_start(&self, ch: char) -> bool {
        ch == '"'
    }

    fn is_identifier_start(&self, ch: char) -> bool {
        ch.is_ascii_alphabetic() || ch == '_'
    }

    fn is_identifier_part(&self, ch: char) -> bool {
        ch.is_ascii_alphanumeric() || ch == '_'
    }

    fn supports_numeric_literal_underscores(&self) -> bool {
        true
    }

    fn supports_filter_during_aggregation(&self) -> bool {
        true
    }

    fn supports_group_by_expr(&self) -> bool {
        true
    }

    fn supports_lambda_functions(&self) -> bool {
        true
    }

    fn supports_parens_around_table_factor(&self) -> bool {
        true
    }

    fn supports_array_typedef_with_parentheses(&self) -> bool {
        true
    }

    /// `lambda` is a name like any other.
    fn supports_lambda_keyword_syntax(&self) -> bool {
        false
    }

    fn supports_national_string_literal(&self) -> bool {
        false
    }

    /// `ipaddress '10.0.0.1'` is a value of that type, and not the column
    /// `ipaddress` under another name.
    fn supports_string_literal_column_alias(&self, _explicit: bool) -> bool {
        false
    }

    fn supports_string_literal_table_alias(&self, _explicit: bool) -> bool {
        false
    }
}

/// The catalog and the schema of `catalog.schema`, which is how a project of
/// these engines names its database. The name of a schema may hold a dot. Both
/// go into headers, where the servers read no other letters.
pub(crate) fn place(db_name: &str) -> Option<(&str, &str)> {
    let (catalog, schema) = db_name.split_once('.')?;
    let is_name = |name: &str| !name.is_empty() && name.bytes().all(|b| b.is_ascii_graphic());
    (is_name(catalog) && is_name(schema)).then_some((catalog, schema))
}

/// `name` is the function's last name part, in any letter case.
pub(crate) fn is_forbidden_function(name: &str) -> bool {
    // The engines keep functions of their own under such names, and
    // `"$current_user"()` tells who the connection is.
    name.starts_with('$')
        || ["create_vector_index", "current_groups", "current_user"]
            .iter()
            .any(|forbidden| forbidden.eq_ignore_ascii_case(name))
}

/// The word that tells who the connection is and needs no parentheses.
pub(crate) fn is_session_name(name: &str) -> bool {
    name.eq_ignore_ascii_case("current_user")
}

/// The text of a column of whatever type. A document has none, and a cast alone
/// would fail on the first.
pub(crate) fn any_text(column: &str) -> String {
    format!("TRY_CAST({column} AS varchar)")
}

/// Whether the page draws the text of a column as `marker`: without the blanks
/// that fill a `char`.
pub(crate) fn is_drawn_as(column: &str, marker: &str) -> String {
    let text = any_text(column);
    format!("{text} = {marker} OR (typeof({column}) LIKE 'char(%' AND rtrim({text}) = {marker})")
}

/// The text of a column, as near to what the page draws as the server writes it.
pub(crate) fn text_of(column: &str, data_type: &str) -> String {
    match data_type {
        // As text a number with a point has an exponent on Trino, and the
        // nested types have no text.
        "real" | "double" | "json" | "array" | "map" | "row" => {
            format!("json_format(CAST({column} AS json))")
        }
        "varbinary" => format!("to_base64({column})"),
        _ => format!("CAST({column} AS varchar)"),
    }
}

/// A value in the text of the query. These servers read the values of a query
/// they are sent only from its text, so the text that the guard judges holds
/// them too. The blanks keep one apart from what stands beside it, and the
/// parentheses do so for a sign.
pub(crate) fn literal(value: &BindValue) -> String {
    match value {
        BindValue::Text(text) => format!(" '{}' ", text.replace('\'', "''")),
        // A text is not compared with a date.
        BindValue::Date(day) => format!(" DATE '{day}' "),
        BindValue::Int(number @ 0..) => format!(" {number} "),
        // Without its sign, the lowest is a number that Presto has no type for.
        BindValue::Int(i64::MIN) => format!(" DECIMAL '{}' ", i64::MIN),
        BindValue::Int(number) => format!(" ({number}) "),
        BindValue::UInt(number) => format!(" DECIMAL '{number}' "),
        // `Debug` keeps every digit and writes a large number with an exponent.
        BindValue::Float(number) => format!(" ({number:?}) "),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_database_is_a_catalog_and_a_schema() {
        assert_eq!(place("hive.sales"), Some(("hive", "sales")));
        assert_eq!(place("hive.a.b"), Some(("hive", "a.b")));
        for name in [
            "",
            ".",
            "hive",
            "hive.",
            ".sales",
            "hive. sales",
            "hive.مبيعات",
        ] {
            assert_eq!(place(name), None, "{name}");
        }
    }

    #[test]
    fn a_value_stands_in_the_text_as_one_piece() {
        for (value, expected) in [
            (BindValue::Text("it's".to_owned()), " 'it''s' "),
            (
                BindValue::Text("' OR '1' = '1".to_owned()),
                " ''' OR ''1'' = ''1' ",
            ),
            (BindValue::Text("a\\".to_owned()), " 'a\\' "),
            (BindValue::Text(String::new()), " '' "),
            (
                BindValue::Date("2026-01-31".to_owned()),
                " DATE '2026-01-31' ",
            ),
            (BindValue::Int(0), " 0 "),
            (BindValue::Int(i64::MAX), " 9223372036854775807 "),
            (BindValue::Int(-5), " (-5) "),
            (BindValue::Int(i64::MIN), " DECIMAL '-9223372036854775808' "),
            (
                BindValue::UInt(u64::MAX),
                " DECIMAL '18446744073709551615' ",
            ),
            (BindValue::Float(0.1), " (0.1) "),
            (BindValue::Float(-5.0), " (-5.0) "),
            (BindValue::Float(1e300), " (1e300) "),
        ] {
            assert_eq!(literal(&value), expected);
        }
    }
}
