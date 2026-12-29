//! What differs between databases in the SQL of a question: one row of short
//! texts per kind of database, which the writer fills in. The browser reads
//! the same rows from `frontend/src/features/builder/dialects.json`, which
//! `just dialects` prints from here.
//!
//! A text holds marks like `{x}` and nothing else, no condition and no loop.
//! A kind close to one already here writes only what it changes:
//! `Dialect { stddev: None, ..POSTGRES }`.

use serde::Serialize;

use super::validate::issue;
use super::{BuilderDef, BuilderIssue, LastUnit, MeasureFn, Rule};

/// Every kind the builder writes for, by its name in `projects.kind`.
pub static DIALECTS: [(&str, Dialect); 3] =
    [("mysql", MYSQL), ("postgres", POSTGRES), ("sqlite", SQLITE)];

/// `{x}` is a column, a day or a filter; the other marks are named beside
/// their field.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Dialect {
    /// Goes around every name, and is doubled inside one.
    pub(super) quote: &'static str,
    /// The longest name in bytes, where a longer one is cut without a word
    /// and the card then looks for a column the result does not have.
    pub(super) name_bytes: Option<usize>,
    /// The first day of the period that holds `{x}`, as a date. The week
    /// starts on Sunday.
    pub(super) day: &'static str,
    pub(super) week: &'static str,
    pub(super) month: &'static str,
    pub(super) quarter: &'static str,
    pub(super) year: &'static str,
    /// The current day, by the database's clock.
    pub(super) today: &'static str,
    /// `{n}` periods before the day `{x}`. `{n3}` is three times `{n}`, for a
    /// database that counts a quarter in months.
    pub(super) back: Units,
    /// One period after the day `{x}`.
    pub(super) next: Units,
    /// The day after `{x}`, a date written in the text.
    pub(super) day_after: &'static str,
    /// The day after `{x}`, the value of a date filter.
    pub(super) filter_day_after: &'static str,
    /// The first day of the month of `{x}`, the value of a date filter.
    pub(super) filter_month: &'static str,
    /// Whether `{x}` holds the text `{p}`, in capitals or not.
    pub(super) like: &'static str,
    /// Empty values come first going up and last going down, as MySQL has them.
    pub(super) asc: &'static str,
    pub(super) desc: &'static str,
    /// The start of the band of width `{w}` that holds `{x}`.
    pub(super) bins: &'static str,
    /// The population's standard deviation, or none where there is no such
    /// function.
    pub(super) stddev: Option<&'static str>,

    // Only the builder's screens read the rest.
    /// Whether `today` is the day in UTC, whatever the server's own clock says.
    pub(super) utc: bool,
    /// Whether a filter has to be of the same type as its column, since any
    /// other is refused, or finds nothing.
    pub(super) strict: bool,
    /// `{a}` over `{b}` with its fraction, and nothing for a zero `{b}`.
    pub(super) divide: &'static str,
    /// `{a}` less `{b}` percent.
    pub(super) discount: &'static str,
    /// One when `{x}` has a value, zero when it does not.
    pub(super) present: &'static str,
    /// Column types as the project's schema names them. One listed nowhere
    /// is only counted, split by, or asked whether it is empty.
    pub(super) numbers: &'static [&'static str],
    /// Texts short enough to be offered as a split nobody asked for.
    pub(super) words: &'static [&'static str],
    pub(super) long_texts: &'static [&'static str],
    pub(super) dates: &'static [&'static str],
}

/// One text per period of "the last N".
#[derive(Debug, Clone, Copy, Serialize)]
pub(super) struct Units {
    day: &'static str,
    month: &'static str,
    quarter: &'static str,
    year: &'static str,
}

impl Units {
    pub(super) fn of(&self, unit: LastUnit) -> &'static str {
        match unit {
            LastUnit::Day => self.day,
            LastUnit::Month => self.month,
            LastUnit::Quarter => self.quarter,
            LastUnit::Year => self.year,
        }
    }
}

/// MySQL and MariaDB. Saved cards hold this text: it does not change.
pub(super) const MYSQL: Dialect = Dialect {
    quote: "`",
    name_bytes: None,
    day: "DATE({x})",
    week: "DATE({x}) - INTERVAL (DAYOFWEEK({x}) - 1) DAY",
    month: "CAST(DATE_FORMAT({x}, '%Y-%m-01') AS DATE)",
    quarter: "MAKEDATE(YEAR({x}), 1) + INTERVAL (QUARTER({x}) - 1) QUARTER",
    year: "MAKEDATE(YEAR({x}), 1)",
    today: "CURDATE()",
    back: Units {
        day: "{x} - INTERVAL {n} DAY",
        month: "{x} - INTERVAL {n} MONTH",
        quarter: "{x} - INTERVAL {n} QUARTER",
        year: "{x} - INTERVAL {n} YEAR",
    },
    next: Units {
        day: "{x} + INTERVAL 1 DAY",
        month: "{x} + INTERVAL 1 MONTH",
        quarter: "{x} + INTERVAL 1 QUARTER",
        year: "{x} + INTERVAL 1 YEAR",
    },
    day_after: "{x} + INTERVAL 1 DAY",
    filter_day_after: "{x} + INTERVAL 1 DAY",
    filter_month: "DATE_FORMAT({x}, '%Y-%m-01')",
    like: "{x} LIKE {p}",
    asc: "ASC",
    desc: "DESC",
    bins: "FLOOR({x} / {w}) * {w}",
    stddev: Some("STDDEV"),
    utc: false,
    strict: false,
    divide: "{a} / NULLIF({b}, 0)",
    discount: "{a} * (1 - {b} / 100)",
    present: "{x} IS NOT NULL",
    numbers: &[
        "tinyint",
        "smallint",
        "mediumint",
        "int",
        "integer",
        "bigint",
        "decimal",
        "numeric",
        "float",
        "double",
        "real",
        "year",
    ],
    words: &["char", "varchar", "enum"],
    long_texts: &["tinytext", "text", "mediumtext", "longtext", "set"],
    dates: &["date", "datetime", "timestamp"],
};

/// Two whole numbers divide to a whole number here, so one of them is made a
/// `NUMERIC` first. A date in the text has no type until it is given one,
/// while a date filter arrives as a `DATE`.
pub(super) const POSTGRES: Dialect = Dialect {
    quote: "\"",
    name_bytes: Some(63),
    day: "CAST({x} AS DATE)",
    week: "CAST({x} AS DATE) - CAST(EXTRACT(DOW FROM {x}) AS INTEGER)",
    month: "CAST(DATE_TRUNC('month', {x}) AS DATE)",
    quarter: "CAST(DATE_TRUNC('quarter', {x}) AS DATE)",
    year: "CAST(DATE_TRUNC('year', {x}) AS DATE)",
    today: "CURRENT_DATE",
    back: Units {
        day: "{x} - {n}",
        month: "{x} - INTERVAL '{n} months'",
        quarter: "{x} - INTERVAL '{n3} months'",
        year: "{x} - INTERVAL '{n} years'",
    },
    next: Units {
        day: "{x} + 1",
        month: "{x} + INTERVAL '1 month'",
        quarter: "{x} + INTERVAL '3 months'",
        year: "{x} + INTERVAL '1 year'",
    },
    day_after: "DATE {x} + 1",
    filter_day_after: "{x} + 1",
    filter_month: "CAST(DATE_TRUNC('month', {x}) AS DATE)",
    like: "{x} ILIKE {p}",
    asc: "ASC NULLS FIRST",
    desc: "DESC NULLS LAST",
    bins: "FLOOR(CAST({x} AS NUMERIC) / {w}) * {w}",
    stddev: Some("STDDEV_POP"),
    utc: true,
    strict: true,
    divide: "CAST({a} AS NUMERIC) / NULLIF({b}, 0)",
    discount: "{a} * (1 - {b} / 100.0)",
    present: "CASE WHEN {x} IS NOT NULL THEN 1 ELSE 0 END",
    numbers: &[
        "smallint",
        "integer",
        "bigint",
        "numeric",
        "real",
        "double precision",
    ],
    words: &["character varying", "character", "text"],
    long_texts: &[],
    dates: &[
        "date",
        "timestamp without time zone",
        "timestamp with time zone",
    ],
};

/// Dates are texts like `2024-03-05 10:00:00`, so a period starts at a text
/// too: `DATE`, never `DATETIME`, whose midnight sorts after the day itself.
/// It is read from the day alone, which a condition compares as it is written:
/// `DATE` would move a time that names its zone to UTC, and the first hours of
/// a day in Riyadh to the day before.
///
/// Names keep the backtick, since a double quote around a name no column has
/// is read as a text. `weekday 0` only moves forward, hence the week by way of
/// the next Sunday. `FLOOR` is missing from some builds and `/` drops the
/// fraction towards zero, hence the band one lower below zero.
///
/// A second date in a filter would be read as a step from the first, and the
/// answer be empty without a word: between brackets the two are an error, as
/// elsewhere. A number worked out in an earlier stage has no type of its own,
/// so it never equals a text, hence `strict`.
pub(super) const SQLITE: Dialect = Dialect {
    quote: "`",
    name_bytes: None,
    day: "DATE(SUBSTR({x}, 1, 10))",
    week: "DATE(SUBSTR({x}, 1, 10), '+1 day', 'weekday 0', '-7 days')",
    month: "DATE(SUBSTR({x}, 1, 10), 'start of month')",
    quarter: "DATE(SUBSTR({x}, 1, 10), 'start of month', '-' || ((SUBSTR({x}, 6, 2) - 1) % 3) || ' months')",
    year: "DATE(SUBSTR({x}, 1, 10), 'start of year')",
    today: "CURRENT_DATE",
    back: Units {
        day: "DATE({x}, '-{n} days')",
        month: "DATE({x}, '-{n} months')",
        quarter: "DATE({x}, '-{n3} months')",
        year: "DATE({x}, '-{n} years')",
    },
    next: Units {
        day: "DATE({x}, '+1 day')",
        month: "DATE({x}, '+1 month')",
        quarter: "DATE({x}, '+3 months')",
        year: "DATE({x}, '+1 year')",
    },
    day_after: "DATE({x}, '+1 day')",
    filter_day_after: "DATE(({x}), '+1 day')",
    filter_month: "DATE(({x}), 'start of month')",
    like: "{x} LIKE {p}",
    asc: "ASC",
    desc: "DESC",
    bins: "((CAST({x} AS INTEGER) / {w}) - ({x} < (CAST({x} AS INTEGER) / {w}) * {w})) * {w}",
    stddev: None,
    utc: true,
    strict: true,
    divide: "CAST({a} AS REAL) / NULLIF({b}, 0)",
    discount: "{a} * (1 - {b} / 100.0)",
    present: "{x} IS NOT NULL",
    numbers: &[
        "int",
        "integer",
        "tinyint",
        "smallint",
        "mediumint",
        "bigint",
        "int2",
        "int8",
        "real",
        "double",
        "double precision",
        "float",
        "numeric",
        "decimal",
    ],
    words: &["text", "char", "character", "varchar", "nchar", "nvarchar"],
    long_texts: &["clob"],
    dates: &["date", "datetime", "timestamp"],
};

impl Dialect {
    /// `None` for a kind the builder does not write for.
    pub fn of(kind: &str) -> Option<&'static Self> {
        DIALECTS
            .iter()
            .find(|(name, _)| *name == kind)
            .map(|(_, dialect)| dialect)
    }

    /// Refuses what the contract allows and this database has no answer for.
    /// It is asked apart from `validate`, since an admin's own SQL is saved
    /// beside a definition without being written again.
    pub fn check(&self, def: &BuilderDef) -> Result<(), BuilderIssue> {
        if let Some(source) = def.source.as_deref() {
            self.check(source)
                .map_err(|err| issue(format!("source.{}", err.path), err.rule))?;
        }
        for (index, computed) in def.computed.iter().enumerate() {
            self.check_name(&computed.name, || format!("computed[{index}].name"))?;
        }
        for (index, breakdown) in def.breakdowns.iter().enumerate() {
            self.check_name(&breakdown.alias, || format!("breakdowns[{index}].as"))?;
        }
        for (index, measure) in def.measures.iter().enumerate() {
            if measure.func == MeasureFn::Stddev && self.stddev.is_none() {
                return Err(issue(format!("measures[{index}].fn"), Rule::Unsupported));
            }
            self.check_name(&measure.alias, || format!("measures[{index}].as"))?;
        }
        Ok(())
    }

    fn check_name(&self, name: &str, path: impl Fn() -> String) -> Result<(), BuilderIssue> {
        match self.name_bytes {
            Some(most) if name.len() > most => Err(issue(path(), Rule::BadLength)),
            _ => Ok(()),
        }
    }
}

/// Puts the values where their marks are. One pass over the text alone: a
/// column may be called `{n}`, and what it is called is never read as a mark.
pub(super) fn fill(text: &str, values: &[(&str, &str)]) -> String {
    let mut filled = String::with_capacity(text.len() * 2);
    let mut rest = text;
    while let Some((before, after)) = rest.split_once('{') {
        let (mark, after) = after.split_once('}').unwrap_or((after, ""));
        let value = values.iter().find(|(name, _)| *name == mark);
        filled.push_str(before);
        filled.push_str(value.map_or("", |(_, value)| value));
        rest = after;
    }
    filled.push_str(rest);
    filled
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_is_never_read_as_a_mark() {
        let filled = fill("{x} LIKE {p}", &[("x", "`{p}`"), ("p", "'{x}{'")]);
        assert_eq!(filled, "`{p}` LIKE '{x}{'");
    }

    #[test]
    fn a_kind_without_a_row_has_no_dialect() {
        assert!(Dialect::of("mysql").is_some());
        assert!(Dialect::of("oracle").is_none());
        assert!(Dialect::of("MySQL").is_none());
    }
}
