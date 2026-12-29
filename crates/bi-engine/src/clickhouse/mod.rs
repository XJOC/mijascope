//! Everything specific to ClickHouse. Nothing outside this folder should know
//! which engine it is talking to, except the `match` on `SourceKind` in
//! `source.rs`, the shared spelling in `dialect.rs`, the guard, the rows
//! wrapper and the explorer's SQL.

pub(crate) mod answer;
pub(crate) mod catalog;
pub(crate) mod dialect;
pub(crate) mod read;
pub(crate) mod session;
pub(crate) mod types;

#[cfg(test)]
mod tests;
