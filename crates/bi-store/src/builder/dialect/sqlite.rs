use super::{Dialect, Units};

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
    every: "{x}.*",
    renames: false,
    day: "DATE(SUBSTR({x}, 1, 10))",
    week: "DATE(SUBSTR({x}, 1, 10), '+1 day', 'weekday 0', '-7 days')",
    month: "DATE(SUBSTR({x}, 1, 10), 'start of month')",
    quarter: "DATE(SUBSTR({x}, 1, 10), 'start of month', '-' || ((SUBSTR({x}, 6, 2) - 1) % 3) || ' months')",
    year: "DATE(SUBSTR({x}, 1, 10), 'start of year')",
    this: Units {
        day: "CURRENT_DATE",
        month: "DATE(SUBSTR(CURRENT_DATE, 1, 10), 'start of month')",
        quarter: "DATE(SUBSTR(CURRENT_DATE, 1, 10), 'start of month', '-' || ((SUBSTR(CURRENT_DATE, 6, 2) - 1) % 3) || ' months')",
        year: "DATE(SUBSTR(CURRENT_DATE, 1, 10), 'start of year')",
    },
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
    written_day: "{x}",
    day_after: "DATE({x}, '+1 day')",
    filter_day_after: "DATE(({x}), '+1 day')",
    filter_month: "DATE(({x}), 'start of month')",
    like: "{x} LIKE {p}",
    text: "{x}",
    asc: "ASC",
    desc: "DESC",
    sorts_by_name: false,
    bins: "((CAST({x} AS INTEGER) / {w}) - ({x} < (CAST({x} AS INTEGER) / {w}) * {w})) * {w}",
    sum: "SUM({x})",
    avg: "AVG({x})",
    min: "MIN({x})",
    max: "MAX({x})",
    stddev: None,
    unpaired: None,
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
