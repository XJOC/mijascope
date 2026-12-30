//! Everything specific to Trino, to Starburst, which is built on it, and to
//! Presto, which it was once: they take the same requests and answer in the
//! same shape. Nothing outside this folder should know which engine it is
//! talking to, except the `match` on `SourceKind` in `source.rs`, the shared
//! spelling in `dialect.rs`, the guard, the rows wrapper and the explorer's
//! SQL.

mod answer;
pub(crate) mod catalog;
pub(crate) mod dialect;
mod document;
pub(crate) mod read;
pub(crate) mod session;
mod types;

#[cfg(test)]
mod tests;
