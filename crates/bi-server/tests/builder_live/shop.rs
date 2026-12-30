//! The generated rows the questions are asked of, the same on every server.
//! The days move with today's date, so the periods the cases name have rows
//! on both sides of each edge.

use sqlx::sqlite::SqliteConnection;
use sqlx::{AssertSqlSafe, Connection, Row};

use crate::Outcome;

/// When each order was made, as steps from now: on the edge of a day, a
/// month, a quarter and a year, one second either side, and on days the
/// cases name outright. One more order has no time at all.
const WHEN: [&str; 45] = [
    "now",
    "start of day",
    "start of day, -1 second",
    "start of day, +1 day",
    "start of day, -1 day",
    "start of day, -6 days",
    "start of day, -7 days",
    "start of day, -30 days",
    "start of day, -31 days",
    "start of month",
    "start of month, -1 second",
    "start of month, -1 month",
    "start of month, -2 months",
    "start of month, -3 months",
    "start of month, -11 months",
    "start of month, -12 months",
    "start of month, +1 month",
    "start of quarter",
    "start of quarter, -1 second",
    "start of quarter, -3 months",
    "start of quarter, -6 months",
    "start of quarter, -12 months",
    "start of quarter, -15 months",
    "start of year",
    "start of year, -1 second",
    "start of year, -1 year",
    "start of year, -2 years",
    "start of year, -3 years",
    "start of year, +1 year",
    "2024-03-05 00:00:00",
    "2024-03-05 23:59:59",
    "2024-03-04 23:59:59",
    "2024-03-06 00:00:00",
    "2024-01-01 00:00:00",
    "2024-01-31 23:59:59",
    "2024-02-01 00:00:00",
    "2024-02-15 10:30:00",
    "2024-03-31 23:59:59",
    "2024-04-01 00:00:00",
    "2023-12-31 23:59:59",
    "2024-02-29 12:00:00",
    "2024-12-31 23:59:59",
    "2025-01-01 00:00:00",
    "2025-06-15 08:00:00",
    "2022-07-04 16:45:00",
];

/// No two of them differ by capitals alone: MySQL would count those as one,
/// which `each_kind_reads_text_in_its_own_way` is about.
const STATUS: [&str; 15] = [
    "'completed'",
    "'a'",
    "'b'",
    "'c'",
    "'void'",
    "'pending'",
    "'late'",
    "'it''s'",
    "'o''k'",
    "'مكتمل 50%'",
    "''",
    "NULL",
    "'open'",
    "'completed'",
    "'x'",
];

/// The first totals are the ones the cases name; a negative, a zero and one
/// that is not known are among them.
const TOTALS: [&str; 12] = [
    "5", "1", "2.5", "-3", "10", "10.5", "0", "-1", "NULL", "150", "7.25", "3",
];

/// How a server writes what the shared rows need.
pub struct Spelling {
    pub quote: &'static str,
    pub stamp: &'static str,
    pub zoned: &'static str,
}

/// The type of a time, which each server has a name of its own for.
const STAMP: &str = "a time";
const ZONED: &str = "a time with its zone";

impl Spelling {
    fn of(&self, data_type: &'static str) -> &'static str {
        match data_type {
            STAMP => self.stamp,
            ZONED => self.zoned,
            shared => shared,
        }
    }
}

/// Each column with its type and what else is said of it.
type Columns = &'static [(&'static str, &'static str, &'static str)];

struct Table {
    name: &'static str,
    columns: Columns,
    rows: String,
}

const ORDERS: Columns = &[
    ("id", "INTEGER", "PRIMARY KEY"),
    ("customer_id", "INTEGER", "NULL"),
    ("status", "VARCHAR(30)", "NULL"),
    ("total", "DECIMAL(10,2)", "NULL"),
    ("discount", "DECIMAL(10,2)", "NULL"),
    ("created_at", STAMP, "NULL"),
    ("delivered_on", "DATE", "NULL"),
    ("seen_at", ZONED, "NULL"),
];

const DAYS: Columns = &[("day", "DATE", "NOT NULL"), ("moment", STAMP, "NOT NULL")];

/// The tables whose rows are the same every day.
const FIXED: [(&str, Columns, &str); 7] = [
    (
        "customers",
        &[
            ("id", "BIGINT", "PRIMARY KEY"),
            ("city", "VARCHAR(40)", "NULL"),
        ],
        "(1, 'Riyadh'), (2, 'Jeddah'), (3, NULL), (4, 'Riyadh')",
    ),
    (
        "city",
        &[
            ("id", "INTEGER", "PRIMARY KEY"),
            ("city", "VARCHAR(20)", "NULL"),
            ("area", "DECIMAL(12,2)", "NOT NULL"),
        ],
        "(1, 'Riyadh', 1000000.00), (2, 'Jeddah', 1000000.01), (3, NULL, 1000000.02)",
    ),
    (
        "order_items",
        &[
            ("customer_id", "INTEGER", "NULL"),
            ("sku", "VARCHAR(10)", "NULL"),
        ],
        "(1, 'x'), (1, 'y'), (2, 'x'), (4, 'z'), (NULL, 'x'), (99, 'x'), (2, 'x')",
    ),
    (
        "order items",
        &[("id", "INTEGER", ""), ("qty", "INTEGER", "NULL")],
        "(1, 2), (2, NULL), (3, 5)",
    ),
    ("طلبات", &[("id", "INTEGER", "")], "(1), (2), (3)"),
    (
        "odd {x}",
        &[("{w}", "INTEGER", "NULL"), ("{p}", "VARCHAR(20)", "NULL")],
        "(7, 'a {X} b'), (12, '{x}'), (-3, 'plain'), (-3, '{X}'), (15, NULL)",
    ),
    (
        "words",
        &[
            ("id", "INTEGER", "PRIMARY KEY"),
            ("word", "VARCHAR(20)", "NOT NULL"),
        ],
        "(1, 'pending'), (2, 'PENDING'), (3, 'أحمد'), (4, 'احمد'), (5, 'Café'), (6, 'cafe'), \
         (7, 'apple'), (8, 'two\nlines')",
    ),
];

/// The tables and their rows, for one server to spell in its own way.
pub struct Shop {
    tables: Vec<Table>,
}

fn moment(steps: &str) -> String {
    if steps.starts_with("20") {
        return format!("'{steps}'");
    }
    let quarter = "'start of month', '-' || ((strftime('%m', 'now') - 1) % 3) || ' months'";
    let steps = steps.split(", ").map(|step| match step {
        "start of quarter" => quarter.to_owned(),
        step => format!("'{step}'"),
    });
    let steps: Vec<_> = steps.skip_while(|step| step == "'now'").collect();
    let from_now = std::iter::once("'now'".to_owned()).chain(steps);
    format!("datetime({})", from_now.collect::<Vec<_>>().join(", "))
}

impl Shop {
    /// SQLite, whose steps from a day are easy to read, works out the days.
    pub async fn open() -> Outcome<Self> {
        let mut calendar = SqliteConnection::connect("sqlite::memory:").await?;
        let fixed = FIXED.map(|(name, columns, rows)| (name, columns, rows.to_owned()));
        let moving = [
            ("orders", ORDERS, orders(&mut calendar).await?),
            ("days", DAYS, days(&mut calendar).await?),
        ];
        let table = |(name, columns, rows)| Table {
            name,
            columns,
            rows,
        };
        Ok(Self {
            tables: fixed.into_iter().chain(moving).map(table).collect(),
        })
    }

    pub fn script(&self, spelling: &Spelling) -> String {
        let q = spelling.quote;
        let one = |Table {
                       name,
                       columns,
                       rows,
                   }: &Table| {
            let columns = columns.iter().map(|(column, data_type, rule)| {
                format!("{q}{column}{q} {} {rule}", spelling.of(data_type))
            });
            let columns = columns.collect::<Vec<_>>().join(", ");
            format!(
                "CREATE TABLE {q}{name}{q} ({columns});
                 INSERT INTO {q}{name}{q} VALUES {rows};"
            )
        };
        self.tables.iter().map(one).collect()
    }

    /// Each table made of its rows, with every value cast to the type of its
    /// column: for a server that takes no text for a day, and knows no keys.
    pub fn casts(&self, place: &str, spelling: &Spelling) -> Vec<String> {
        let q = spelling.quote;
        let one = |Table {
                       name,
                       columns,
                       rows,
                   }: &Table| {
            let names = columns.iter().map(|(column, ..)| format!("{q}{column}{q}"));
            let names = names.collect::<Vec<_>>().join(", ");
            let casts = columns.iter().map(|(column, data_type, _)| {
                let data_type = spelling.of(data_type);
                format!("CAST({q}{column}{q} AS {data_type}) AS {q}{column}{q}")
            });
            let casts = casts.collect::<Vec<_>>().join(", ");
            format!(
                "CREATE TABLE {place}.{q}{name}{q} AS
                 SELECT {casts} FROM (VALUES {rows}) AS t ({names})"
            )
        };
        self.tables.iter().map(one).collect()
    }
}

async fn orders(calendar: &mut SqliteConnection) -> Outcome<String> {
    let moments = WHEN.map(moment).join(", ");
    let row = sqlx::query(AssertSqlSafe(format!("SELECT {moments}")))
        .fetch_one(calendar)
        .await?;
    let mut orders = Vec::new();
    for i in 0..=WHEN.len() {
        let customer = ["1", "2", "3", "NULL", "4", "99"][i % 6];
        let total = TOTALS
            .get(i)
            .map_or_else(|| format!("{}.{}", 20 + i, i % 10), |t| (*t).to_owned());
        let (at, day) = match i < WHEN.len() {
            true => {
                let at: String = row.try_get(i)?;
                (format!("'{at}'"), format!("'{}'", &at[..10]))
            }
            false => ("NULL".to_owned(), "NULL".to_owned()),
        };
        let status = STATUS[i % STATUS.len()];
        orders.push(format!(
            "({}, {customer}, {status}, {total}, 1.00, {at}, {day}, {at})",
            i + 1
        ));
    }
    Ok(orders.join(",\n"))
}

async fn days(calendar: &mut SqliteConnection) -> Outcome<String> {
    let days = sqlx::query(
        "WITH RECURSIVE d(x) AS (SELECT '2019-01-01' UNION ALL
           SELECT date(x, '+1 day') FROM d WHERE x < '2032-12-31') SELECT x FROM d",
    )
    .fetch_all(calendar)
    .await?;
    let days: Result<Vec<_>, sqlx::Error> = days
        .iter()
        .map(|row| {
            let day: String = row.try_get(0)?;
            Ok(format!("('{day}', '{day} 23:59:59')"))
        })
        .collect();
    Ok(days?.join(",\n"))
}
