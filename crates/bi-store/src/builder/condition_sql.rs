//! One condition as SQL. The browser's `conditionSql.ts` writes the same
//! text, byte for byte.

use super::dialect::{Dialect, fill};
use super::sql_text::{column_sql, quote_text};
use super::{BuilderDef, Condition, LastUnit, Op, text};

/// The parts of a condition that always apply, and the parts that apply only
/// when a filter has a value, each already wrapped as `[[AND …]]`.
#[derive(Default)]
pub(super) struct ConditionParts {
    pub(super) fixed: Vec<String>,
    pub(super) optional: Vec<String>,
}

fn fixed(parts: Vec<String>) -> ConditionParts {
    ConditionParts {
        fixed: parts,
        optional: Vec::new(),
    }
}

fn one(part: String) -> ConditionParts {
    fixed(vec![part])
}

fn optional(parts: Vec<String>) -> ConditionParts {
    ConditionParts {
        fixed: Vec::new(),
        optional: parts.iter().map(|part| format!("[[AND {part}]]")).collect(),
    }
}

/// The value at `index`, empty when there is none: `validate` has already
/// counted the values of every operation.
fn value(condition: &Condition, index: usize) -> &str {
    condition
        .values
        .as_deref()
        .and_then(|values| values.get(index))
        .map_or("", String::as_str)
}

fn all_values(condition: &Condition) -> impl Iterator<Item = &String> {
    condition.values.iter().flatten()
}

/// `is_not` and `ne` keep the rows where the column is NULL, as Metabase does.
fn list_condition(column: &str, values: &[String], negate: bool) -> ConditionParts {
    let text = match values {
        [only] => format!("{column} {} {only}", if negate { "<>" } else { "=" }),
        _ => {
            let word = if negate { "NOT IN" } else { "IN" };
            format!("{column} {word} ({})", values.join(", "))
        }
    };
    one(if negate {
        format!("({text} OR {column} IS NULL)")
    } else {
        text
    })
}

fn last_condition(d: &Dialect, column: &str, condition: &Condition) -> ConditionParts {
    // `validate` requires all three of a `last` condition.
    let (Some(unit), Some(count), Some(current)) =
        (condition.unit, condition.count, condition.current)
    else {
        return ConditionParts::default();
    };
    let start = d.this.of(unit);
    let earlier = |periods: u32| {
        let (n, n3) = (periods.to_string(), periods.saturating_mul(3).to_string());
        fill(d.back.of(unit), &[("x", start), ("n", &n), ("n3", &n3)])
    };
    if !current {
        return fixed(vec![
            format!("{column} >= {}", earlier(count)),
            format!("{column} < {start}"),
        ]);
    }
    // The running period is the first of the `count`, so only count - 1
    // earlier ones come before it.
    let back = count.saturating_sub(1);
    let from = if back == 0 {
        start.to_owned()
    } else {
        earlier(back)
    };
    let end = fill(d.next.of(unit), &[("x", start)]);
    fixed(vec![
        format!("{column} >= {from}"),
        format!("{column} < {end}"),
    ])
}

fn written_day(d: &Dialect, day: &str) -> String {
    fill(d.written_day, &[("x", &quote_text(day))])
}

fn day_after(d: &Dialect, day: &str) -> String {
    let next = quote_text(&text::next_day(day));
    fill(d.day_after, &[("x", &quote_text(day)), ("next", &next)])
}

fn between_condition(d: &Dialect, column: &str, first: &str, second: &str) -> ConditionParts {
    // The format tells a range of days from a range of numbers: the definition
    // carries no column type.
    if text::is_date(first) {
        return fixed(vec![
            format!("{column} >= {}", written_day(d, first)),
            format!("{column} < {}", day_after(d, second)),
        ]);
    }
    one(format!("{column} BETWEEN {first} AND {second}"))
}

/// The operations that take their value from a dashboard filter.
fn filter_condition(d: &Dialect, column: &str, condition: &Condition) -> ConditionParts {
    let filter = condition.filter.as_deref().unwrap_or_default();
    match condition.op {
        Op::Filter => optional(vec![format!("{column} IN ({{{{{filter}}}}})")]),
        Op::FilterMonth => {
            let start = fill(d.filter_month, &[("x", &format!("{{{{{filter}}}}}"))]);
            let end = fill(d.next.of(LastUnit::Month), &[("x", &start)]);
            optional(vec![format!("{column} >= {start} AND {column} < {end}")])
        }
        _ => {
            let from = condition.from.as_ref();
            let to = condition.to.as_ref();
            let from = from.map(|name| format!("{column} >= {{{{{name}}}}}"));
            let to = to.map(|name| {
                let end = fill(d.filter_day_after, &[("x", &format!("{{{{{name}}}}}"))]);
                format!("{column} < {end}")
            });
            optional(from.into_iter().chain(to).collect())
        }
    }
}

pub(super) fn condition_parts(
    d: &Dialect,
    def: &BuilderDef,
    condition: &Condition,
) -> ConditionParts {
    let column = column_sql(d, def, &condition.column);
    let column = column.as_str();
    let first = value(condition, 0);
    let negate = matches!(condition.op, Op::IsNot | Op::Ne);
    let compare = |sign: &str| one(format!("{column} {sign} {first}"));
    let like = |text: String| one(fill(d.like, &[("x", column), ("p", &quote_text(&text))]));
    let text = || fill(d.text, &[("x", column)]);
    match condition.op {
        Op::Is | Op::IsNot => {
            let quoted: Vec<String> = all_values(condition).map(|v| quote_text(v)).collect();
            list_condition(column, &quoted, negate)
        }
        Op::Eq | Op::Ne => {
            let numbers: Vec<String> = all_values(condition).cloned().collect();
            list_condition(column, &numbers, negate)
        }
        Op::Contains => like(format!("%{first}%")),
        Op::StartsWith => like(format!("{first}%")),
        Op::Empty => one(format!("({column} IS NULL OR {} = '')", text())),
        Op::NotEmpty => one(format!("({column} IS NOT NULL AND {} <> '')", text())),
        Op::Null => one(format!("{column} IS NULL")),
        Op::NotNull => one(format!("{column} IS NOT NULL")),
        Op::Gt => compare(">"),
        Op::Gte => compare(">="),
        Op::Lt => compare("<"),
        Op::Lte => compare("<="),
        Op::Between => between_condition(d, column, first, value(condition, 1)),
        Op::On => fixed(vec![
            format!("{column} >= {}", written_day(d, first)),
            format!("{column} < {}", day_after(d, first)),
        ]),
        Op::Before => one(format!("{column} < {}", written_day(d, first))),
        Op::After => one(format!("{column} >= {}", day_after(d, first))),
        Op::Last => last_condition(d, column, condition),
        Op::Filter | Op::FilterRange | Op::FilterMonth => filter_condition(d, column, condition),
    }
}
