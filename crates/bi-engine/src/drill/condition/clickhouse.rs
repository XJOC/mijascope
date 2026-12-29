//! The same for ClickHouse.

use super::moment;
use crate::template::BindValue;

/// The server fails a query that compares a number, a day or a member of an
/// enum with a text that is none, so the text of the column is compared. That
/// of a `FixedString` ends in the NUL bytes that fill it, which the page does
/// not draw.
pub(super) fn condition(
    column: &str,
    value: &str,
    mut bind: impl FnMut(BindValue) -> String,
) -> String {
    let text = format!("toStringCutToZero(toString({column}))");
    let marker = bind(BindValue::Text(value.to_owned()));
    if value.starts_with(['[', '{']) {
        // An array, a tuple or a map, drawn as JSON.
        return format!("({text} = {marker} OR toJSONString({column}) = {marker})");
    }
    if let Some((day, time)) = moment(value) {
        // A fraction of zeros is not drawn.
        let spaced = bind(BindValue::Text(format!("{day} {time}")));
        return format!(
            "({text} IN ({marker}, {spaced}) \
             OR replaceRegexpOne({text}, '\\\\.0+$', '') = {spaced})"
        );
    }
    if let Some(short) = without_last_zeros(value) {
        // The text of a decimal leaves out the zeros that the page draws.
        let short = bind(BindValue::Text(short.to_owned()));
        return format!(
            "({text} = {marker} \
             OR (toTypeName({column}) LIKE '%Decimal%' AND {text} = {short}))"
        );
    }
    if let Some((digits, exponent)) = value.split_once("e+")
        && value.parse::<f64>().is_ok()
    {
        let written = bind(BindValue::Text(format!("{digits}e{exponent}")));
        return format!("{text} IN ({marker}, {written})");
    }
    format!("{text} = {marker}")
}

/// `47.1` for `47.10`, and `47` for `47.00`.
fn without_last_zeros(value: &str) -> Option<&str> {
    let (whole, fraction) = value.split_once('.')?;
    let is_digits = |text: &str| text.bytes().all(|byte| byte.is_ascii_digit());
    let is_decimal = is_digits(whole.strip_prefix('-').unwrap_or(whole)) && is_digits(fraction);
    (is_decimal && fraction.ends_with('0'))
        .then(|| value.trim_end_matches('0').trim_end_matches('.'))
}

#[cfg(test)]
mod tests {
    use super::super::condition;
    use crate::source::SourceKind::ClickHouse;
    use crate::template::BindValue;

    const TEXT: &str = "toStringCutToZero(toString(c))";

    /// The condition on the column `c` after one bound variable, and the texts
    /// it adds.
    fn on(value: &str) -> (String, Vec<BindValue>) {
        let mut binds = vec![BindValue::Int(7)];
        let sql = condition("c", value, ClickHouse, &mut binds);
        assert_eq!(binds.remove(0), BindValue::Int(7));
        (sql, binds)
    }

    fn texts(values: &[&str]) -> Vec<BindValue> {
        let text = |value: &&str| BindValue::Text((*value).to_owned());
        values.iter().map(text).collect()
    }

    #[test]
    fn a_plain_value_is_compared_with_the_text_of_the_column() {
        for value in [
            "paid",
            "true",
            "3",
            "-47.1",
            "2024-05-06",
            "2024-05-06T07:08:09Z",
            "10.0.0.1",
            "1.2.30",
            "v1.0",
            "e+",
            "",
        ] {
            let (sql, binds) = on(value);
            assert_eq!(sql, format!("{TEXT} = {{p2:String}}"), "{value}");
            assert_eq!(binds, texts(&[value]));
        }
    }

    #[test]
    fn a_value_drawn_another_way_is_compared_with_what_the_server_writes_too() {
        for (value, written, expected) in [
            (
                "47.10",
                "47.1",
                "(TEXT = {p2:String} OR (toTypeName(c) LIKE '%Decimal%' AND TEXT = {p3:String}))",
            ),
            (
                "-100.00",
                "-100",
                "(TEXT = {p2:String} OR (toTypeName(c) LIKE '%Decimal%' AND TEXT = {p3:String}))",
            ),
            ("1e+21", "1e21", "TEXT IN ({p2:String}, {p3:String})"),
            (
                "2024-05-06T07:08:09",
                "2024-05-06 07:08:09",
                "(TEXT IN ({p2:String}, {p3:String}) \
                 OR replaceRegexpOne(TEXT, '\\\\.0+$', '') = {p3:String})",
            ),
        ] {
            let (sql, binds) = on(value);
            assert_eq!(sql, expected.replace("TEXT", TEXT), "{value}");
            assert_eq!(binds, texts(&[value, written]));
        }
    }

    #[test]
    fn a_nested_value_is_compared_as_json_too() {
        for value in ["[1,2]", "{\"a\":1}"] {
            let (sql, binds) = on(value);
            let json = "toJSONString(c) = {p2:String}";
            assert_eq!(sql, format!("({TEXT} = {{p2:String}} OR {json})"));
            assert_eq!(binds, texts(&[value]));
        }
    }
}
