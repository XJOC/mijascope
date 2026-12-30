//! What differs between databases in the SQL of a question: one row of short
//! texts per kind of database, which the writer fills in. The browser reads
//! the same rows from `frontend/src/features/builder/dialects.json`, which
//! `just dialects` prints from here.
//!
//! A text holds marks like `{x}` and nothing else, no condition and no loop.
//! A kind close to one already here writes only what it changes:
//! `Dialect { stddev: None, ..POSTGRES }`.

mod clickhouse;
mod mysql;
mod postgres;
mod sqlite;
mod trino;

use serde::Serialize;

use super::validate::issue;
use super::{BuilderDef, BuilderIssue, LastUnit, MeasureFn, Rule};
pub(super) use mysql::MYSQL;

/// Every kind the builder writes for, by its name in `projects.kind`.
pub static DIALECTS: [(&str, Dialect); 6] = [
    ("mysql", MYSQL),
    ("postgres", postgres::POSTGRES),
    ("sqlite", sqlite::SQLITE),
    ("clickhouse", clickhouse::CLICKHOUSE),
    ("trino", trino::TRINO),
    ("presto", trino::TRINO),
];

/// `{x}` is a column, a day or a filter; the other marks are named beside
/// their field.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Dialect {
    /// Goes around every name, and is doubled inside one.
    pub(super) quote: &'static str,
    /// The longest name in bytes, where a longer one is cut without a word
    /// and the card then looks for a column the result does not have.
    pub(super) name_bytes: Option<usize>,
    /// Every column of `{x}`, the only table of its stage.
    pub(super) every: &'static str,
    /// Whether the database names the columns of a join in a way of its own, so
    /// that the query has to name each one: the `id` that the next stage asks
    /// for would be called `customers.id`.
    pub(super) renames: bool,
    /// The first day of the period that holds `{x}`, as a date. The week
    /// starts on Sunday.
    pub(super) day: &'static str,
    pub(super) week: &'static str,
    pub(super) month: &'static str,
    pub(super) quarter: &'static str,
    pub(super) year: &'static str,
    /// The first day of the current period, by the database's clock.
    pub(super) this: Units,
    /// `{n}` periods before the day `{x}`. `{n3}` is three times `{n}`, for a
    /// database that counts a quarter in months.
    pub(super) back: Units,
    /// One period after the day `{x}`.
    pub(super) next: Units,
    /// The day `{x}`, written in the text between quotes, as a column is
    /// compared with it.
    pub(super) written_day: &'static str,
    /// The day after `{x}`, a date written in the text. `{next}` is that day
    /// written out, for a database that is better given no sum of a text.
    pub(super) day_after: &'static str,
    /// The day after `{x}`, the value of a date filter.
    pub(super) filter_day_after: &'static str,
    /// The first day of the month of `{x}`, the value of a date filter.
    pub(super) filter_month: &'static str,
    /// Whether `{x}` holds the text `{p}`, in capitals or not.
    pub(super) like: &'static str,
    /// `{x}` where it is compared with an empty text.
    pub(super) text: &'static str,
    /// Empty values come first going up and last going down, as MySQL has them.
    pub(super) asc: &'static str,
    pub(super) desc: &'static str,
    /// Whether rows are sorted by the name that a column has in the answer, for
    /// a database that takes the `city.id` after `ORDER BY` for a part of the
    /// answer's own column `city`.
    pub(super) sorts_by_name: bool,
    /// The start of the band of width `{w}` that holds `{x}`.
    pub(super) bins: &'static str,
    /// These are NULL where there is no value to work with.
    pub(super) sum: &'static str,
    pub(super) avg: &'static str,
    pub(super) min: &'static str,
    pub(super) max: &'static str,
    /// The population's standard deviation, or none where there is no such
    /// function.
    pub(super) stddev: Option<&'static str>,
    /// The last line of a question that keeps rows without their pair, for a
    /// database that would not leave their other side NULL.
    pub(super) unpaired: Option<&'static str>,

    // Only the builder's screens read the rest.
    /// Whether `this` is in UTC, whatever the server's own clock says.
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
