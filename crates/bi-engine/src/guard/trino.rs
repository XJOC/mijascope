//! What Trino and Presto read another way than the rest. Few of their words are
//! kept for one use, a table stands in a catalog and a schema, and a call in a
//! `FROM` may hand a whole query to another database.

use std::ops::ControlFlow;

use sqlparser::ast::{Expr, Ident, ObjectName, ObjectNamePart, TableFactor};
use sqlparser::keywords::Keyword;
use sqlparser::tokenizer::{Token, TokenWithSpan};

use super::lexical::word_length;
use crate::EngineError;
use crate::trino::dialect::place;

/// All that the servers know outside quotes and comments, besides letters,
/// digits and `_`.
const SIGNS: &[u8] = b" \t\r\n+-*/%=<>!.,;()[]|";

/// A name in another alphabet, a marker and any other sign are errors there. So
/// what the parser makes of them, which may be a query, is never what runs.
pub(super) fn check_code(rest: &str) -> Result<(), EngineError> {
    let after = rest.as_bytes().get(word_length(rest));
    if after.is_none_or(|byte| SIGNS.contains(byte) || matches!(byte, b'\'' | b'"')) {
        Ok(())
    } else {
        Err(EngineError::SqlUnsupported)
    }
}

/// `LIMIT` and `OFFSET` may name anything there. In `FROM orders limit (a, b),
/// other.secret` one is an alias, and a second table follows. The clause has a
/// number after it.
pub(super) fn names_by_limit(tokens: &[TokenWithSpan]) -> bool {
    let tokens = tokens.iter().map(|token| &token.token);
    let mut tokens = tokens
        .filter(|token| !matches!(token, Token::Whitespace(_)))
        .peekable();
    let mut before = &Token::EOF;
    while let Some(token) = tokens.next() {
        let starts_clause = is_word(token, &[Keyword::LIMIT, Keyword::OFFSET]);
        if starts_clause && *before != Token::Period {
            match tokens.peek() {
                Some(Token::Number(..)) => {}
                Some(token) if is_word(token, &[Keyword::ALL]) => {}
                _ => return true,
            }
        }
        before = token;
    }
    false
}

fn is_word(token: &Token, keywords: &[Keyword]) -> bool {
    matches!(token, Token::Word(word) if keywords.contains(&word.keyword))
}

/// A call in a `FROM`. `TABLE(system.query(…))` runs a text on the database that
/// a catalog stands for, and each connector brings calls of its own, so only the
/// two that count are let through.
pub(super) fn check_table_call(factor: &TableFactor) -> ControlFlow<EngineError> {
    let is_known = match factor {
        TableFactor::Table {
            name,
            args: Some(_),
            ..
        } => is_call_of(name, "unnest") && name.0.iter().all(is_bare),
        TableFactor::TableFunction { expr, .. } => {
            matches!(expr, Expr::Function(call) if is_call_of(&call.name, "sequence"))
        }
        TableFactor::Function { .. } => false,
        _ => true,
    };
    if is_known {
        ControlFlow::Continue(())
    } else {
        ControlFlow::Break(EngineError::SqlForbiddenFunction)
    }
}

fn is_call_of(name: &ObjectName, function: &str) -> bool {
    matches!(name.0.as_slice(), [ObjectNamePart::Identifier(name)]
        if name.value.eq_ignore_ascii_case(function))
}

fn is_bare(part: &ObjectNamePart) -> bool {
    part.as_ident()
        .is_some_and(|name| name.quote_style.is_none())
}

/// Every name is kept in small letters, one in quotes too.
pub(super) fn is_project_schema(schema: &Ident, project_db: &str) -> bool {
    place(project_db).is_some_and(|(_, own)| own.eq_ignore_ascii_case(&schema.value))
}

pub(super) fn is_project_place(catalog: &Ident, schema: &Ident, project_db: &str) -> bool {
    place(project_db).is_some_and(|(own, _)| own.eq_ignore_ascii_case(&catalog.value))
        && is_project_schema(schema, project_db)
}

#[cfg(test)]
#[path = "trino_tests.rs"]
mod tests;
