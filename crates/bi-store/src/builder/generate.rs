//! SQL from a question, one clause per line in a fixed order (PROJECT_PLAN
//! section 8). The clauses are the same for every kind of database; what
//! differs is a text of its `Dialect`. The server writes the SQL of a person
//! who is not an admin with this, so it never takes their text. The browser's
//! `generate.ts` writes the same, byte for byte (`cases.json`). Only the
//! server writes the multi-level pivot query.

mod pivot;

pub use pivot::generate_pivot_sql;

use super::condition_sql::condition_parts;
use super::dialect::{Dialect, MYSQL, fill};
use super::sql_text::{bucket_sql, column_sql, measure_column_sql, quote_name};
use super::{
    Breakdown, BuilderDef, BuilderIssue, ColumnRef, JoinKind, Measure, MeasureFn, SortDir, SortKey,
    validate,
};

/// The SQL of `def` for MySQL and MariaDB, the only kinds the catalog, the
/// metrics, the period comparisons and the pivot levels are written for.
pub fn generate_sql(def: &BuilderDef) -> Result<String, BuilderIssue> {
    generate_sql_for(&MYSQL, def)
}

/// The SQL of `def`, with no `;` at the end. A definition `validate` or the
/// database refuses gets none: numbers and expressions go into the text as
/// written, so those checks are what make the text safe to run.
pub fn generate_sql_for(d: &Dialect, def: &BuilderDef) -> Result<String, BuilderIssue> {
    validate(def)?;
    d.check(def)?;
    let mut lines = clauses(d, def);
    // Said once, of the whole query, whichever stage has the join.
    let unpaired = d.unpaired.filter(|_| keeps_unpaired(def));
    lines.extend(unpaired.map(str::to_owned));
    Ok(lines.join("\n"))
}

/// Whether a stage of the question keeps the rows that a join has no pair for.
fn keeps_unpaired(def: &BuilderDef) -> bool {
    def.joins.iter().any(|join| join.kind != JoinKind::Inner)
        || def.source.as_deref().is_some_and(keeps_unpaired)
}

/// The clauses one by one, each item of a list on its own. An earlier stage's
/// are indented as whole texts: a line break inside one is part of a value,
/// and spaces after it would ask for another value.
fn clauses(d: &Dialect, def: &BuilderDef) -> Vec<String> {
    let mut lines = list_lines("SELECT", &select_items(d, def));
    let table = quote_name(d, &def.table);
    if let Some(source) = def.source.as_deref() {
        lines.push("FROM (".into());
        lines.extend(clauses(d, source).iter().map(|line| format!("  {line}")));
        lines.push(format!(") AS {table}"));
    } else {
        lines.push(format!("FROM {table}"));
    }
    lines.extend(join_lines(d, def));
    lines.extend(where_lines(d, def));
    let groups: Vec<String> = def
        .breakdowns
        .iter()
        .map(|b| breakdown_sql(d, def, b))
        .collect();
    lines.extend(list_lines("GROUP BY", &groups));
    lines.extend(list_lines("ORDER BY", &order_items(d, def)));
    if let Some(limit) = def.limit {
        lines.push(format!("LIMIT {limit}"));
    }
    lines
}

/// A list of items under a keyword, one per line, the later ones aligned
/// under the first.
fn list_lines(keyword: &str, items: &[String]) -> Vec<String> {
    let indent = " ".repeat(keyword.len() + 1);
    let lead = format!("{keyword} ");
    items
        .iter()
        .enumerate()
        .map(|(position, item)| {
            let comma = if position + 1 < items.len() { "," } else { "" };
            let lead = if position == 0 { &lead } else { &indent };
            format!("{lead}{item}{comma}")
        })
        .collect()
}

fn breakdown_sql(d: &Dialect, def: &BuilderDef, breakdown: &Breakdown) -> String {
    let column = column_sql(d, def, &breakdown.column);
    if let Some(width) = def.bin_width {
        return fill(d.bins, &[("x", &column), ("w", &width.to_string())]);
    }
    match breakdown.bucket {
        None => column,
        Some(bucket) => bucket_sql(d, bucket, &column),
    }
}

fn measure_sql(d: &Dialect, def: &BuilderDef, measure: &Measure) -> String {
    let value = aggregate_sql(d, def, measure);
    if def.running
        && matches!(measure.func, MeasureFn::Count | MeasureFn::Sum)
        && let [group] = def.breakdowns.as_slice()
    {
        let order = breakdown_sql(d, def, group);
        // The first order by the group is the one the answer comes in.
        let mut orders = def.sort.iter();
        let first = orders.find(|s| matches!(&s.by, SortKey::Result(r) if r.result == group.alias));
        let desc = first.is_some_and(|s| s.dir == SortDir::Desc);
        let dir = if desc { d.desc } else { d.asc };
        return format!("SUM({value}) OVER (ORDER BY {order} {dir} ROWS UNBOUNDED PRECEDING)");
    }
    value
}

fn aggregate_sql(d: &Dialect, def: &BuilderDef, measure: &Measure) -> String {
    // Only `count` has no column, as `validate` holds.
    let column = measure.column.as_ref();
    let column = column.map_or_else(String::new, |column| measure_column_sql(d, def, column));
    let text = match measure.func {
        MeasureFn::Count => return "COUNT(*)".to_owned(),
        MeasureFn::Distinct => return format!("COUNT(DISTINCT {column})"),
        MeasureFn::Sum => d.sum,
        MeasureFn::Avg => d.avg,
        // `Dialect::check` refuses it where there is none.
        MeasureFn::Stddev => d.stddev.unwrap_or("STDDEV({x})"),
        MeasureFn::Min => d.min,
        MeasureFn::Max => d.max,
    };
    fill(text, &[("x", &column)])
}

/// What a chosen column is called in the answer.
fn own_name(column: &ColumnRef) -> &str {
    match column {
        ColumnRef::Computed(column) => &column.computed,
        ColumnRef::Table(column) => &column.name,
    }
}

fn row_items(d: &Dialect, def: &BuilderDef) -> Vec<String> {
    let is_joined = !def.joins.is_empty();
    if def.columns.is_empty() {
        let every = if is_joined { "{x}.*" } else { d.every };
        return vec![fill(every, &[("x", &quote_name(d, &def.table))])];
    }
    // Two columns of one name cannot both be given it.
    let is_only = |name: &str| {
        let mut same = def.columns.iter().filter(|other| own_name(other) == name);
        same.nth(1).is_none()
    };
    let items = def.columns.iter().map(|column| {
        let (value, name) = (column_sql(d, def, column), own_name(column));
        let is_computed = matches!(column, ColumnRef::Computed(_));
        if is_computed || (d.renames && is_joined && is_only(name)) {
            format!("{value} AS {}", quote_name(d, name))
        } else {
            value
        }
    });
    items.collect()
}

fn select_items(d: &Dialect, def: &BuilderDef) -> Vec<String> {
    if def.breakdowns.is_empty() && def.measures.is_empty() {
        return row_items(d, def);
    }
    let named = |value: String, alias: &str| format!("{value} AS {}", quote_name(d, alias));
    let breakdowns = def
        .breakdowns
        .iter()
        .map(|b| named(breakdown_sql(d, def, b), &b.alias));
    let measures = def
        .measures
        .iter()
        .map(|m| named(measure_sql(d, def, m), &m.alias));
    breakdowns.chain(measures).collect()
}

fn join_lines(d: &Dialect, def: &BuilderDef) -> impl Iterator<Item = String> {
    def.joins.iter().map(|join| {
        let kind = match join.kind {
            JoinKind::Inner => "INNER",
            JoinKind::Left => "LEFT",
            JoinKind::RightOuter => "RIGHT OUTER",
        };
        let table = quote_name(d, &join.table);
        let from = quote_name(d, &join.from);
        let predicate = |column: &str, other: &str, comparison: super::Comparison| {
            use super::Comparison;
            let left = format!("{from}.{}", quote_name(d, column));
            let right = format!("{table}.{}", quote_name(d, other));
            let op = match comparison {
                // The order of the original equality matters for saved SQL.
                Comparison::Eq => return format!("{right} = {left}"),
                Comparison::Ne => "<>",
                Comparison::Lt => "<",
                Comparison::Lte => "<=",
                Comparison::Gt => ">",
                Comparison::Gte => ">=",
            };
            format!("{left} {op} {right}")
        };
        let mut text = format!(
            "{kind} JOIN {table} ON {}",
            predicate(&join.column, &join.ref_column, join.comparison)
        );
        for pair in &join.and {
            text.push_str(" AND ");
            text.push_str(&predicate(&pair.column, &pair.ref_column, pair.comparison));
        }
        text
    })
}

/// Fixed conditions first, in order, then the blocks that wait for a filter
/// value.
fn where_lines(d: &Dialect, def: &BuilderDef) -> Vec<String> {
    let mut fixed = Vec::new();
    let mut optional = Vec::new();
    for condition in &def.conditions {
        let parts = condition_parts(d, def, condition);
        if def.any_of.is_some() && !parts.fixed.is_empty() {
            fixed.push(format!("({})", parts.fixed.join(" AND ")));
        } else {
            fixed.extend(parts.fixed);
        }
        optional.extend(parts.optional);
    }
    if let Some(count) = def.any_of {
        let alternatives: Vec<_> = fixed.drain(..usize::from(count)).collect();
        fixed.insert(0, format!("({})", alternatives.join(" OR ")));
    }
    if fixed.is_empty() && optional.is_empty() {
        return Vec::new();
    }
    // A block starts with AND, so it needs a condition before it.
    let mut lines: Vec<String> = fixed
        .iter()
        .enumerate()
        .map(|(position, text)| {
            let lead = if position == 0 { "WHERE" } else { "  AND" };
            format!("{lead} {text}")
        })
        .collect();
    if lines.is_empty() {
        lines.push("WHERE 1 = 1".to_owned());
    }
    lines.extend(optional.iter().map(|text| format!("  {text}")));
    lines
}

/// Whether the answer has this column under its own name, and no other by it,
/// not even in other capitals.
fn is_in_answer(def: &BuilderDef, column: &ColumnRef) -> bool {
    if def.columns.is_empty() {
        return matches!(column, ColumnRef::Table(column) if column.table == def.table);
    }
    let name = own_name(column).to_lowercase();
    let is_same = |other: &&ColumnRef| own_name(other).to_lowercase() == name;
    let mut same = def.columns.iter().filter(is_same);
    same.next() == Some(column) && same.next().is_none()
}

fn order_items(d: &Dialect, def: &BuilderDef) -> Vec<String> {
    def.sort
        .iter()
        .map(|sort| {
            let target = match &sort.by {
                SortKey::Result(by) => quote_name(d, &by.result),
                SortKey::Column(column) if d.sorts_by_name && is_in_answer(def, column) => {
                    quote_name(d, own_name(column))
                }
                SortKey::Column(column) => column_sql(d, def, column),
            };
            let dir = match sort.dir {
                SortDir::Desc => d.desc,
                SortDir::Asc => d.asc,
            };
            format!("{target} {dir}")
        })
        .collect()
}
