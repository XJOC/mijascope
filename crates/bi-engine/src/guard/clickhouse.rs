//! What ClickHouse reads another way than the rest. A table may stand for a
//! value after `IN`, and a value for a table after `ARRAY JOIN`. `WITH` may
//! name a value, and a function may be given to another by its name alone.

use std::ops::ControlFlow;

use sqlparser::ast::{
    Expr, Function, FunctionArg, FunctionArgExpr, FunctionArguments, InTarget, JoinOperator,
    ObjectName, ObjectNamePart, Query, Select, Setting, TableFactor, Value,
};
use sqlparser::tokenizer::{Token, TokenWithSpan};

use super::Guard;
use crate::EngineError;
use crate::clickhouse::dialect::{
    NULLS_SETTING, is_forbidden_function, is_table_function, marker_length,
};
use crate::source::SourceKind;

mod settle;

pub(super) use settle::settle;

/// Outside quotes and comments the server knows ASCII letters, digits and some
/// signs, and more than the parser does: `“a”` is a name to it and `−` a minus,
/// `$$` begins a text, and both `#` and `//` a comment. `{a:Identifier}` is the
/// name of a table that the request gives.
pub(super) fn check_code(rest: &str) -> Result<(), EngineError> {
    let is_in_word = |byte: &u8| byte.is_ascii_alphanumeric() || *byte == b'_';
    let word = rest.bytes().take_while(|byte| is_in_word(byte)).count();
    let is_read_alike = match rest.as_bytes().get(word) {
        Some(b'{') if word == 0 => marker_length(rest).is_some(),
        Some(b'$' | b'#' | b'@') => false,
        Some(b'/') => rest.as_bytes().get(word + 1) != Some(&b'/'),
        Some(byte) => byte.is_ascii(),
        None => true,
    };
    if is_read_alike {
        Ok(())
    } else {
        Err(EngineError::SqlUnsupported)
    }
}

/// `identity | file` is a function to the newest servers, which calls the two in
/// turn, and neither name is read as a call. The sign means nothing else to any
/// of them.
pub(super) fn joins_functions(token: &TokenWithSpan) -> bool {
    token.token == Token::Pipe
}

/// A backslash escapes in a name too, so `"sys\x74em"` is `system`, and the
/// parser would leave it as it is written.
pub(super) fn check_quoted(text: &str) -> Result<(), EngineError> {
    if text.starts_with(['"', '`']) && text.contains('\\') {
        Err(EngineError::SqlUnsupported)
    } else {
        Ok(())
    }
}

impl Guard<'_> {
    /// The settings of the whole query alone, and only the one that says what
    /// a join answers for a row it does not find. Any other could change what
    /// the request asked for, and `FORMAT` the way the answer is written.
    pub(super) fn check_settings(&self, query: &Query) -> ControlFlow<EngineError> {
        let is_known = |setting: &Setting| {
            setting.key.value == NULLS_SETTING
                && matches!(&setting.value, Expr::Value(value)
                    if matches!(&value.value, Value::Number(number, _) if number == "1"))
        };
        let is_allowed = match &query.settings {
            None => true,
            Some(settings) => {
                self.whole.is_some_and(|whole| std::ptr::eq(whole, query))
                    && matches!(settings.as_slice(), [setting] if is_known(setting))
            }
        };
        if is_allowed && query.format_clause.is_none() {
            ControlFlow::Continue(())
        } else {
            ControlFlow::Break(EngineError::SqlUnsupported)
        }
    }

    /// Notes what the parser takes for tables after `ARRAY JOIN`: a list of
    /// values, up to the next join.
    pub(super) fn note_array_joins(&mut self, select: &Select) {
        if self.kind != SourceKind::ClickHouse {
            return;
        }
        let mut in_list = false;
        for from in &select.from {
            if in_list {
                self.note_value(&from.relation);
            }
            for join in &from.joins {
                in_list = matches!(
                    join.join_operator,
                    JoinOperator::ArrayJoin
                        | JoinOperator::LeftArrayJoin
                        | JoinOperator::InnerArrayJoin
                );
                if in_list {
                    self.note_value(&join.relation);
                }
            }
        }
    }

    fn note_value(&mut self, factor: &TableFactor) {
        if let TableFactor::Table { name, .. } = factor {
            self.values.insert(name);
        }
    }

    pub(super) fn is_value(&self, name: &ObjectName) -> bool {
        self.values.contains(&std::ptr::from_ref(name))
    }

    /// A call in a `FROM`. It may read a file, another server or a table that
    /// it names in text, and new ones arrive with each version, so only those
    /// that count are let through.
    pub(super) fn check_table_function(&self, name: &ObjectName) -> ControlFlow<EngineError> {
        match name.0.as_slice() {
            [ObjectNamePart::Identifier(name)] if is_table_function(&name.value) => {
                ControlFlow::Continue(())
            }
            _ => ControlFlow::Break(EngineError::SqlForbiddenFunction),
        }
    }

    /// `x IN (other.secret)` reads the table, with or without the brackets.
    pub(super) fn check_in(&self, target: &InTarget) -> ControlFlow<EngineError> {
        let InTarget::List(list) = target else {
            return ControlFlow::Continue(());
        };
        list.iter()
            .try_for_each(|item| match without_brackets(item) {
                Expr::CompoundIdentifier(parts) => match parts.as_slice() {
                    [db, _] => self.check_database(db),
                    _ => ControlFlow::Break(EngineError::SqlForeignDatabase),
                },
                _ => ControlFlow::Continue(()),
            })
    }

    /// `arrayMap(file, ['/etc/hosts'])` calls `file`: since version 26 the
    /// name of a function does for a lambda.
    pub(super) fn check_lambda(&self, function: &Function) -> ControlFlow<EngineError> {
        let takes_lambda = |name: &str| {
            let name = name.to_ascii_lowercase();
            name.starts_with("array") || name.starts_with("map")
        };
        let name = function.name.0.last().and_then(ObjectNamePart::as_ident);
        if let FunctionArguments::List(list) = &function.args
            && let [FunctionArg::Unnamed(FunctionArgExpr::Expr(first)), _, ..] =
                list.args.as_slice()
            && let Expr::Identifier(called) = without_brackets(first)
            && name.is_some_and(|name| takes_lambda(&name.value))
            && is_forbidden_function(&called.value)
        {
            return ControlFlow::Break(EngineError::SqlForbiddenFunction);
        }
        ControlFlow::Continue(())
    }
}

fn without_brackets(mut expr: &Expr) -> &Expr {
    while let Expr::Nested(inner) = expr {
        expr = inner;
    }
    expr
}

#[cfg(test)]
#[path = "clickhouse_tests.rs"]
mod tests;
