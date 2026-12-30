//! How the engines spell what query builders write by hand: identifiers and
//! bind markers. The explorer and the rows wrapper share them, so a name
//! is quoted in one place.

use crate::source::SourceKind;
use crate::template::BindValue;
use crate::{clickhouse, trino};

/// An identifier: in backticks for MySQL and ClickHouse and double quotes for
/// the others, with every closing quote doubled.
pub(crate) fn quote(name: &str, kind: SourceKind) -> String {
    let quote = match kind {
        SourceKind::MySql | SourceKind::ClickHouse => '`',
        SourceKind::Postgres | SourceKind::Sqlite | SourceKind::Trino | SourceKind::Presto => '"',
    };
    let doubled = format!("{quote}{quote}");
    let name = name.replace(quote, &doubled);
    match kind {
        // A backslash escapes inside a name too.
        SourceKind::ClickHouse => format!("{quote}{}{quote}", name.replace('\\', "\\\\")),
        _ => format!("{quote}{name}{quote}"),
    }
}

/// Keeps `value` after the ones bound before it, and returns the marker that
/// stands for it in the SQL. Trino and Presto know no markers, so there it is
/// the value itself and nothing is kept.
pub(crate) fn bind(value: BindValue, kind: SourceKind, binds: &mut Vec<BindValue>) -> String {
    let number = binds.len() + 1;
    let marker = match kind {
        SourceKind::MySql | SourceKind::Sqlite => "?".to_owned(),
        SourceKind::Postgres => format!("${number}"),
        SourceKind::ClickHouse => clickhouse::dialect::marker(number, &value),
        SourceKind::Trino | SourceKind::Presto => return trino::dialect::literal(&value),
    };
    binds.push(value);
    marker
}
