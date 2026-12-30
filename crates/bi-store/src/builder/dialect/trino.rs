use super::{Dialect, Units};

/// Trino, Starburst and Presto.
///
/// Days: a time that has a zone keeps the one it was written in, which is UTC
/// in most tables, and gives the days of that zone. A condition compares it by
/// the server's own. So every period is counted in the server's zone, which is
/// nothing to a time without one.
///
/// Types: a text is not compared with a date, so a day in the text is written as
/// one.
///
/// Numbers: `1 - 15 / 100.0` is 0.8 on Presto, and was on Trino, and the average
/// of a decimal has no more places than the decimal. Hence the doubles.
pub(super) const TRINO: Dialect = Dialect {
    quote: "\"",
    name_bytes: None,
    every: "{x}.*",
    renames: false,
    day: "CAST(at_timezone({x}, current_timezone()) AS date)",
    week: "date_add('day', -1, date_trunc('week', date_add('day', 1, CAST(at_timezone({x}, current_timezone()) AS date))))",
    month: "CAST(date_trunc('month', at_timezone({x}, current_timezone())) AS date)",
    quarter: "CAST(date_trunc('quarter', at_timezone({x}, current_timezone())) AS date)",
    year: "CAST(date_trunc('year', at_timezone({x}, current_timezone())) AS date)",
    this: Units {
        day: "current_date",
        month: "date_trunc('month', current_date)",
        quarter: "date_trunc('quarter', current_date)",
        year: "date_trunc('year', current_date)",
    },
    back: Units {
        day: "date_add('day', -{n}, {x})",
        month: "date_add('month', -{n}, {x})",
        quarter: "date_add('quarter', -{n}, {x})",
        year: "date_add('year', -{n}, {x})",
    },
    next: Units {
        day: "date_add('day', 1, {x})",
        month: "date_add('month', 1, {x})",
        quarter: "date_add('quarter', 1, {x})",
        year: "date_add('year', 1, {x})",
    },
    written_day: "DATE {x}",
    day_after: "DATE {next}",
    filter_day_after: "date_add('day', 1, {x})",
    filter_month: "date_trunc('month', {x})",
    like: "lower({x}) LIKE lower({p})",
    text: "{x}",
    asc: "ASC NULLS FIRST",
    desc: "DESC NULLS LAST",
    sorts_by_name: true,
    bins: "FLOOR(CAST({x} AS double) / {w}) * {w}",
    sum: "SUM({x})",
    avg: "AVG(CAST({x} AS double))",
    min: "MIN({x})",
    max: "MAX({x})",
    stddev: Some("STDDEV_POP({x})"),
    unpaired: None,
    utc: false,
    strict: true,
    divide: "CAST({a} AS double) / NULLIF({b}, 0)",
    discount: "{a} * (1 - CAST({b} AS double) / 100)",
    present: "CASE WHEN {x} IS NOT NULL THEN 1 ELSE 0 END",
    numbers: &[
        "tinyint", "smallint", "integer", "bigint", "decimal", "real", "double",
    ],
    words: &["varchar", "char"],
    long_texts: &[],
    dates: &["date", "timestamp", "timestamp with time zone"],
};
