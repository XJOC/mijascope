//! The kinds of database, and what a project may say of its connection on each.

use crate::EngineError;
use crate::http;
use crate::trino;

/// Engines a project can use. A variant is added when its engine is built.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceKind {
    MySql,
    Postgres,
    Sqlite,
    ClickHouse,
    /// Starburst too, which is Trino with more around it.
    Trino,
    Presto,
}

impl SourceKind {
    /// Reads `projects.kind`, which may hold any name: this is the one list of
    /// those that run.
    pub fn from_name(kind: &str) -> Result<Self, EngineError> {
        match kind {
            "mysql" => Ok(Self::MySql),
            "postgres" => Ok(Self::Postgres),
            "sqlite" => Ok(Self::Sqlite),
            "clickhouse" => Ok(Self::ClickHouse),
            "trino" => Ok(Self::Trino),
            "presto" => Ok(Self::Presto),
            _ => Err(EngineError::SourceKindUnsupported),
        }
    }

    /// Whether a yes or no is the number 1 or 0 to the engine, although an
    /// answer spells it `true` or `false`: a filter is then given the number,
    /// since MySQL reads the word `true` as 0.
    pub fn numeric_bool(self) -> bool {
        match self {
            Self::MySql | Self::Sqlite => true,
            Self::Postgres | Self::ClickHouse | Self::Trino | Self::Presto => false,
        }
    }

    /// Whether `db_name` can name what a project's queries read. The database
    /// of a SQLite file is called `main`, and Trino and Presto keep their
    /// schemas in catalogs.
    pub fn takes_db_name(self, db_name: &str) -> bool {
        match self {
            Self::MySql | Self::Postgres | Self::ClickHouse => true,
            Self::Sqlite => db_name == "main",
            Self::Trino | Self::Presto => trino::dialect::place(db_name).is_some(),
        }
    }

    /// Whether a server can be asked under this name. Trino and Presto read it
    /// from a header, which holds no other letters.
    pub fn takes_user(self, user: &str) -> bool {
        !self.is_trino() || user.bytes().all(|byte| matches!(byte, b' '..=b'~'))
    }

    /// Whether a server on this port may be told a password. Without TLS Trino
    /// refuses one, and Presto takes one that anyone on the way could read.
    /// Both then go by the user's name alone.
    pub fn takes_password(self, port: u16) -> bool {
        !self.is_trino() || http::is_tls_port(port)
    }

    /// Presto was Trino once, and the two still read one SQL.
    pub(crate) fn is_trino(self) -> bool {
        matches!(self, Self::Trino | Self::Presto)
    }
}
