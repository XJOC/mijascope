//! Which names a query may say: the tables and the functions of the project's
//! own database, and no word that is a call by itself.

use std::ops::ControlFlow;

use sqlparser::ast::{
    Expr, Function, FunctionArg, FunctionArgExpr, FunctionArguments, Ident, ObjectName,
    ObjectNamePart, SetExpr, Value,
};

use super::{Guard, trino};
use crate::source::SourceKind;
use crate::{EngineError, mysql, postgres, sqlite};

impl Guard<'_> {
    pub(super) fn check_function(&self, name: &ObjectName) -> ControlFlow<EngineError> {
        // The last part is judged before the schema, so `pg_catalog.pg_sleep`
        // is a forbidden function and not only a foreign schema.
        let last = name.0.last().and_then(ObjectNamePart::as_ident);
        if let Some(last) = last {
            let forbidden = match self.kind {
                SourceKind::MySql => mysql::dialect::is_forbidden_function(&last.value),
                SourceKind::Postgres => postgres::dialect::is_forbidden_function(&last.value),
                SourceKind::Sqlite => sqlite::dialect::is_forbidden_function(&last.value),
                SourceKind::ClickHouse => {
                    crate::clickhouse::dialect::is_forbidden_function(&last.value)
                }
                SourceKind::Trino | SourceKind::Presto => {
                    crate::trino::dialect::is_forbidden_function(&last.value)
                }
            };
            if forbidden {
                return ControlFlow::Break(EngineError::SqlForbiddenFunction);
            }
        }
        self.check_qualified(name)?;
        ControlFlow::Continue(())
    }

    /// `current_setting('TimeZone')`, the one setting a report converts
    /// times with.
    pub(super) fn reads_time_zone(&self, function: &Function) -> bool {
        let FunctionArguments::List(list) = &function.args else {
            return false;
        };
        let [FunctionArg::Unnamed(FunctionArgExpr::Expr(Expr::Value(argument)))] =
            list.args.as_slice()
        else {
            return false;
        };
        let [name] = function.name.0.as_slice() else {
            return false;
        };
        self.kind == SourceKind::Postgres
            && name
                .as_ident()
                .is_some_and(|name| name.value.eq_ignore_ascii_case("current_setting"))
            && matches!(&argument.value, Value::SingleQuotedString(setting)
                if setting.eq_ignore_ascii_case("timezone"))
    }

    /// A relation named without a schema: PostgreSQL searches its catalog
    /// first, and a keyword there is a call.
    pub(super) fn check_unqualified(&self, name: &Ident) -> ControlFlow<EngineError> {
        if self.kind == SourceKind::Postgres && postgres::dialect::is_system_relation(&name.value) {
            return ControlFlow::Break(EngineError::SqlForeignDatabase);
        }
        self.check_keyword(name)
    }

    /// A quoted name is a column or a table; the bare word is the keyword.
    pub(super) fn check_keyword(&self, name: &Ident) -> ControlFlow<EngineError> {
        let keyword = match self.kind {
            SourceKind::MySql => mysql::dialect::is_session_name(&name.value),
            SourceKind::Postgres => postgres::dialect::is_session_name(&name.value),
            // SQLite has no keyword that tells who the connection is.
            SourceKind::Sqlite => false,
            SourceKind::ClickHouse => crate::clickhouse::dialect::is_session_name(&name.value),
            SourceKind::Trino | SourceKind::Presto => {
                crate::trino::dialect::is_session_name(&name.value)
            }
        };
        if keyword && name.quote_style.is_none() {
            return ControlFlow::Break(EngineError::SqlForbiddenFunction);
        }
        ControlFlow::Continue(())
    }

    /// Accepts `name` or `db.name` with the project database, and returns the
    /// last part so callers can inspect the bare name.
    pub(super) fn check_qualified<'n>(
        &self,
        name: &'n ObjectName,
    ) -> ControlFlow<EngineError, &'n Ident> {
        let parts: Vec<&Ident> = match name.0.iter().map(ObjectNamePart::as_ident).collect() {
            Some(parts) => parts,
            None => return ControlFlow::Break(EngineError::SqlUnsupported),
        };
        match parts.as_slice() {
            [name] => ControlFlow::Continue(name),
            [db, name] => {
                self.check_database(db)?;
                ControlFlow::Continue(name)
            }
            [catalog, schema, name]
                if self.kind.is_trino()
                    && trino::is_project_place(catalog, schema, self.project_db) =>
            {
                ControlFlow::Continue(name)
            }
            _ => ControlFlow::Break(EngineError::SqlForeignDatabase),
        }
    }

    /// MySQL on Linux treats database names case-sensitively, and ClickHouse
    /// everywhere, so the match is exact. PostgreSQL folds an unquoted schema
    /// name to lower case first, and SQLite ignores the case of ASCII letters.
    pub(super) fn check_database(&self, db: &Ident) -> ControlFlow<EngineError> {
        let same = match self.kind {
            SourceKind::MySql | SourceKind::ClickHouse => db.value == self.project_db,
            SourceKind::Postgres => postgres::dialect::folded(db) == self.project_db,
            SourceKind::Sqlite => sqlite::dialect::is_project_schema(&db.value, self.project_db),
            SourceKind::Trino | SourceKind::Presto => trino::is_project_schema(db, self.project_db),
        };
        if same {
            ControlFlow::Continue(())
        } else {
            ControlFlow::Break(EngineError::SqlForeignDatabase)
        }
    }

    /// `TABLE db.t` keeps its names outside `ObjectName`, so the relation
    /// hook never sees them.
    pub(super) fn check_set_expr(&self, body: &SetExpr) -> ControlFlow<EngineError> {
        match body {
            SetExpr::SetOperation { left, right, .. } => {
                self.check_set_expr(left)?;
                self.check_set_expr(right)
            }
            SetExpr::Table(table) => match (&table.schema_name, &table.table_name) {
                (Some(db), _) => self.check_database(db),
                (None, Some(name)) => self.check_unqualified(name),
                (None, None) => ControlFlow::Continue(()),
            },
            _ => ControlFlow::Continue(()),
        }
    }
}
