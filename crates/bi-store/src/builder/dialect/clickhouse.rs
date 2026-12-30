use super::{Dialect, Units};

/// Three things set the texts apart.
///
/// Days: a `Date` ends in 1970, and a `toStartOf…` function gives a day before
/// that the period of some other day, without a word. So a column's periods are
/// counted from its `Date32`, which reaches back, and so are the months, the
/// quarters and the years before today. A condition is never given a `Date32`:
/// the server begins one at midnight in its own time zone, and a `Date` or a day
/// in a text at midnight in the column's.
///
/// Missing values: a column is seldom `Nullable`, and then the sum of no rows
/// is a zero, their minimum the year 1970, and the side of a join that has no
/// pair a row of zeros. Hence the `OrNull` functions and the setting.
///
/// Names: the servers before version 26 look for what stands before a dot among
/// the columns first, and refuse `city.*` where the table `city` has a column of
/// that name.
///
/// An enum is compared with its own members alone, hence `text`, which also
/// leaves out the bytes that fill a `FixedString` up. A decimal divides to as
/// many places as it has and drops the rest, hence the floats. The deviation of
/// large numbers close to each other is zero unless it is the `Stable` one.
pub(super) const CLICKHOUSE: Dialect = Dialect {
    quote: "`",
    name_bytes: None,
    every: "*",
    renames: true,
    day: "toDate32({x})",
    week: "toDate32({x}) - toDayOfWeek({x}) % 7",
    month: "toDate32({x}) - toDayOfMonth({x}) + 1",
    quarter: "addMonths(toDate32({x}) - toDayOfMonth({x}) + 1, -((toMonth({x}) - 1) % 3))",
    year: "toDate32({x}) - toDayOfYear({x}) + 1",
    this: Units {
        day: "today()",
        month: "toStartOfMonth(today())",
        quarter: "toStartOfQuarter(today())",
        year: "toStartOfYear(today())",
    },
    back: Units {
        day: "{x} - INTERVAL {n} DAY",
        month: "toString(toDate32({x}) - INTERVAL {n} MONTH)",
        quarter: "toString(toDate32({x}) - INTERVAL {n} QUARTER)",
        year: "toString(toDate32({x}) - INTERVAL {n} YEAR)",
    },
    next: Units {
        day: "{x} + INTERVAL 1 DAY",
        month: "{x} + INTERVAL 1 MONTH",
        quarter: "{x} + INTERVAL 1 QUARTER",
        year: "{x} + INTERVAL 1 YEAR",
    },
    written_day: "{x}",
    day_after: "{next}",
    filter_day_after: "{x} + 1",
    filter_month: "{x} - toDayOfMonth({x}) + 1",
    like: "toString({x}) ILIKE {p}",
    text: "toString({x})",
    asc: "ASC NULLS FIRST",
    desc: "DESC NULLS LAST",
    sorts_by_name: false,
    bins: "floor(toFloat64({x}) / {w}) * {w}",
    sum: "sumOrNull({x})",
    avg: "avgOrNull({x})",
    min: "minOrNull({x})",
    max: "maxOrNull({x})",
    stddev: Some("stddevPopStableOrNull({x})"),
    unpaired: Some("SETTINGS join_use_nulls = 1"),
    utc: false,
    strict: true,
    divide: "toFloat64({a}) / nullIf({b}, 0)",
    discount: "{a} * (1 - toFloat64({b}) / 100)",
    present: "{x} IS NOT NULL",
    numbers: &[
        "int8", "int16", "int32", "int64", "int128", "int256", "int512", "uint8", "uint16",
        "uint32", "uint64", "uint128", "uint256", "uint512", "float32", "float64", "bfloat16",
        "decimal",
    ],
    words: &["string", "fixedstring", "enum8", "enum16"],
    long_texts: &[],
    dates: &["date", "date32", "datetime", "datetime64"],
};
