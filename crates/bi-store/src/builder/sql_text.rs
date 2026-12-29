//! Names, texts, columns and time periods as SQL. The browser's
//! `sqlText.ts` writes the same text, byte for byte.

use super::dialect::{Dialect, fill};
use super::{Bucket, BuilderDef, ColumnRef, LastUnit};

/// Every name goes between quotes, so there is no list of reserved words.
pub(super) fn quote_name(d: &Dialect, name: &str) -> String {
    let quote = d.quote;
    format!("{quote}{}{quote}", name.replace(quote, &quote.repeat(2)))
}

/// A text value between quotes, with each quote doubled: the same under either
/// `NO_BACKSLASH_ESCAPES` setting, since `validate` refuses a backslash.
pub(super) fn quote_text(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// The expression of a computed column, as the person wrote it.
fn computed_expr<'a>(def: &'a BuilderDef, name: &str) -> &'a str {
    def.computed
        .iter()
        .find(|column| column.name == name)
        .map_or("", |column| column.expr.as_str())
}

/// A column where a whole value is wanted: a computed column goes between
/// parentheses.
pub(super) fn column_sql(d: &Dialect, def: &BuilderDef, column: &ColumnRef) -> String {
    match column {
        ColumnRef::Computed(computed) => format!("({})", computed_expr(def, &computed.computed)),
        ColumnRef::Table(column) => {
            let table = quote_name(d, &column.table);
            format!("{table}.{}", quote_name(d, &column.name))
        }
    }
}

/// A column inside an aggregate function, which already has its own
/// parentheses.
pub(super) fn measure_column_sql(d: &Dialect, def: &BuilderDef, column: &ColumnRef) -> String {
    match column {
        ColumnRef::Computed(computed) => computed_expr(def, &computed.computed).to_owned(),
        ColumnRef::Table(_) => column_sql(d, def, column),
    }
}

/// The first day of the period that holds `column`, as a date.
pub(super) fn bucket_sql(d: &Dialect, bucket: Bucket, column: &str) -> String {
    let text = match bucket {
        Bucket::Day => d.day,
        Bucket::Week => d.week,
        Bucket::Month => d.month,
        Bucket::Quarter => d.quarter,
        Bucket::Year => d.year,
    };
    fill(text, &[("x", column)])
}

/// The first day of the current day, month, quarter or year.
pub(super) fn period_start_sql(d: &Dialect, unit: LastUnit) -> String {
    let bucket = match unit {
        LastUnit::Day => return d.today.to_owned(),
        LastUnit::Month => Bucket::Month,
        LastUnit::Quarter => Bucket::Quarter,
        LastUnit::Year => Bucket::Year,
    };
    bucket_sql(d, bucket, d.today)
}
