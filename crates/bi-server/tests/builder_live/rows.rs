//! Whether two servers gave the same answer.

use bi_store::builder::{BuilderDef, ColumnRef, SortKey};
use serde_json::Value;

/// The columns of `orders` in their own order, which a question that names
/// none comes back with.
const ORDERS: [&str; 8] = [
    "id",
    "customer_id",
    "status",
    "total",
    "discount",
    "created_at",
    "delivered_on",
    "seen_at",
];

/// `None` for a cell with no value, which no text can be taken for.
type Cell = Option<String>;

/// A cell without what each kind adds of its own. A number keeps four places,
/// which is as far as MySQL divides, and SQLite has no fixed point. A time that
/// has a zone comes from PostgreSQL and from Trino with `Z` at its end.
fn cell(value: &Value) -> Cell {
    let text = match value {
        Value::Null => return None,
        Value::String(text) => text,
        other => return cell(&Value::String(other.to_string())),
    };
    let is_time = |text: &&str| text.starts_with("20") && text.contains(':');
    let text = text.strip_suffix('Z').filter(is_time).unwrap_or(text);
    Some(match text.parse::<f64>() {
        Ok(number) if number.is_finite() => format!("{:.4}", (number * 1e4).round() / 1e4 + 0.0),
        _ => text.to_owned(),
    })
}

pub fn plain(rows: &[Value]) -> Vec<Vec<Cell>> {
    let cells = |row: &Value| row.as_array().map(|row| row.iter().map(cell).collect());
    rows.iter().filter_map(cells).collect()
}

/// The places in a row that the question sorts by.
fn sorted(def: &BuilderDef) -> Vec<usize> {
    let results: Vec<&String> = def
        .breakdowns
        .iter()
        .map(|b| &b.alias)
        .chain(def.measures.iter().map(|m| &m.alias))
        .collect();
    let place = |by: &SortKey| match by {
        SortKey::Result(by) => results.iter().position(|name| **name == by.result),
        SortKey::Column(ColumnRef::Table(column)) if def.columns.is_empty() => {
            ORDERS.iter().position(|name| *name == column.name)
        }
        SortKey::Column(column) => def.columns.iter().position(|c| c == column),
    };
    def.sort.iter().filter_map(|sort| place(&sort.by)).collect()
}

/// What differs between two answers to one question, if anything. The rows
/// may come in any order where the question asks for none; where it does, the
/// columns it sorts by have to agree row by row, and tied rows may trade
/// places.
pub fn difference(def: &BuilderDef, wanted: &[Value], got: &[Value]) -> Option<String> {
    let (wanted, got) = (plain(wanted), plain(got));
    let all = |rows: &[Vec<Cell>]| {
        let mut rows = rows.to_vec();
        rows.sort();
        rows
    };
    let (a, b) = (all(&wanted), all(&got));
    if a != b {
        let only = |x: &[Vec<Cell>], y: &[Vec<Cell>]| {
            let rows: Vec<_> = x
                .iter()
                .filter(|row| !y.contains(row))
                .take(5)
                .cloned()
                .collect();
            format!("{rows:?}")
        };
        return Some(format!(
            "{} rows and {}; only there {}; only here {}",
            a.len(),
            b.len(),
            only(&a, &b),
            only(&b, &a)
        ));
    }
    let places = sorted(def);
    let order = |rows: &[Vec<Cell>]| -> Vec<Vec<Cell>> {
        let keys = |row: &Vec<Cell>| places.iter().filter_map(|&i| row.get(i).cloned()).collect();
        rows.iter().map(keys).collect()
    };
    let (a, b) = (order(&wanted), order(&got));
    (a != b).then(|| format!("another order: {a:?} and {b:?}"))
}
