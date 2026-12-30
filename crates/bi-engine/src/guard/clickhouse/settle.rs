//! Says in words that `sqlparser` knows what ClickHouse says in its own. The
//! result is judged and never run: every name and every value of the query is
//! still in it, a table still where a table stands, and only the words between
//! them are others.

use std::collections::{HashMap, HashSet};

use sqlparser::keywords::{Keyword, RESERVED_FOR_TABLE_ALIAS};
use sqlparser::tokenizer::{Token, TokenWithSpan};

pub(in crate::guard) fn settle(mut tokens: Vec<TokenWithSpan>) -> Vec<TokenWithSpan> {
    // The parser steps over them, and without them each word has its neighbours
    // beside it.
    tokens.retain(|token| !matches!(token.token, Token::Whitespace(_)));
    let tokens = drop_strictness(merge_markers(tokens));
    let mut tokens = reword(&call_arrays(tokens));
    join_limits(&mut tokens);
    name_values(tokens)
}

fn keyword(token: &TokenWithSpan) -> Keyword {
    match &token.token {
        Token::Word(word) => word.keyword,
        _ => Keyword::NoKeyword,
    }
}

/// Makes one token of a marker such as `{p1:String}`. No other brace comes this
/// far.
fn merge_markers(tokens: Vec<TokenWithSpan>) -> Vec<TokenWithSpan> {
    let mut merged = Vec::with_capacity(tokens.len());
    let mut in_marker = false;
    for mut token in tokens {
        match token.token {
            Token::LBrace => {
                in_marker = true;
                token.token = Token::Placeholder("?".to_owned());
                merged.push(token);
            }
            Token::RBrace => in_marker = false,
            _ if in_marker => {}
            _ => merged.push(token),
        }
    }
    merged
}

/// Which of the rows it finds a join takes, or that it has to find none.
const STRICTNESS: [Keyword; 5] = [
    Keyword::ALL,
    Keyword::ANTI,
    Keyword::ANY,
    Keyword::ASOF,
    Keyword::SEMI,
];

const SIDES: [Keyword; 6] = [
    Keyword::CROSS,
    Keyword::FULL,
    Keyword::INNER,
    Keyword::LEFT,
    Keyword::OUTER,
    Keyword::RIGHT,
];

/// Makes `LEFT JOIN` of `ANY LEFT JOIN` and of `LEFT ANY JOIN`. Both read the
/// same two tables.
fn drop_strictness(tokens: Vec<TokenWithSpan>) -> Vec<TokenWithSpan> {
    let mut kept = Vec::with_capacity(tokens.len());
    let mut before_join = false;
    for token in tokens.into_iter().rev() {
        let keyword = keyword(&token);
        if before_join && STRICTNESS.contains(&keyword) {
            continue;
        }
        before_join = keyword == Keyword::JOIN || before_join && SIDES.contains(&keyword);
        kept.push(token);
    }
    kept.reverse();
    kept
}

/// Makes `array(1, 2)` of `[1, 2]` after a comma or a join. In the list of an
/// `ARRAY JOIN` the parser looks for tables, and a call may be one.
fn call_arrays(tokens: Vec<TokenWithSpan>) -> Vec<TokenWithSpan> {
    let mut settled: Vec<TokenWithSpan> = Vec::with_capacity(tokens.len());
    let mut open = Vec::new();
    for mut token in tokens {
        match token.token {
            Token::LBracket => {
                let is_item = settled.last().is_some_and(|before| {
                    before.token == Token::Comma || keyword(before) == Keyword::JOIN
                });
                if is_item {
                    settled.push(TokenWithSpan::new(
                        Token::make_word("array", None),
                        token.span,
                    ));
                    token.token = Token::LParen;
                }
                open.push(is_item);
            }
            Token::RBracket if open.pop() == Some(true) => token.token = Token::RParen,
            _ => {}
        }
        settled.push(token);
    }
    settled
}

/// Makes `count() AND (x)` of `count() FILTER (WHERE x)`, `'7 day'` of
/// `INTERVAL '7 day'`, `USING (id)` of `USING id`, `orders AS o` of
/// `orders AS o FINAL`, and `name DESC` of `name DESC COLLATE 'ar'`.
fn reword(tokens: &[TokenWithSpan]) -> Vec<TokenWithSpan> {
    let mut settled = Vec::with_capacity(tokens.len());
    for (i, token) in tokens.iter().enumerate() {
        let (before, next) = (&tokens[..i], tokens.get(i + 1).map(|next| &next.token));
        let same_place = |new| TokenWithSpan::new(new, token.span);
        let follows = |word| before.last().is_some_and(|before| keyword(before) == word);
        match keyword(token) {
            Keyword::FILTER if next == Some(&Token::LParen) => {
                settled.push(same_place(Token::make_keyword("AND")));
            }
            Keyword::WHERE if ends_in_filter(before) => {}
            Keyword::INTERVAL if next.is_some_and(names_its_unit) => {}
            Keyword::FINAL if ends_in_short_name(before) => {}
            Keyword::COLLATE if matches!(next, Some(Token::SingleQuotedString(_))) => {}
            _ if matches!(token.token, Token::SingleQuotedString(_))
                && follows(Keyword::COLLATE) => {}
            _ if matches!(token.token, Token::Word(_)) && follows(Keyword::USING) => {
                settled.push(same_place(Token::LParen));
                settled.push(token.clone());
                settled.push(same_place(Token::RParen));
            }
            _ => settled.push(token.clone()),
        }
    }
    settled
}

fn ends_in_filter(before: &[TokenWithSpan]) -> bool {
    matches!(before, [.., word, open]
        if keyword(word) == Keyword::FILTER && open.token == Token::LParen)
}

fn names_its_unit(length: &Token) -> bool {
    matches!(length, Token::SingleQuotedString(text)
        if text.contains(|c: char| c.is_ascii_alphabetic()))
}

/// Whether a table has just been given its short name. The parser takes a
/// `FINAL` there for a second one, and any other for the first.
fn ends_in_short_name(before: &[TokenWithSpan]) -> bool {
    let is_from = |token| matches!(keyword(token), Keyword::FROM | Keyword::JOIN);
    let is_name = |token: &TokenWithSpan| {
        matches!(&token.token, Token::Word(word)
            if word.keyword != Keyword::AS && !RESERVED_FOR_TABLE_ALIAS.contains(&word.keyword))
    };
    match before {
        [.., last] if !is_name(last) => false,
        [.., word, _] if keyword(word) == Keyword::AS => true,
        [.., from, _, period, _, _] if period.token == Token::Period => is_from(from),
        [.., from, _, _] => is_from(from),
        _ => false,
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Limit {
    None,
    Rows,
    By,
}

/// `LIMIT 1 BY city LIMIT 10` has two limits, and the parser knows one. The
/// second becomes one more of the values after `BY`.
fn join_limits(tokens: &mut [TokenWithSpan]) {
    let (mut limit, mut outer) = (Limit::None, Vec::new());
    for token in tokens {
        match (&token.token, keyword(token)) {
            (Token::LParen | Token::LBracket, _) => {
                outer.push(std::mem::replace(&mut limit, Limit::None));
            }
            (Token::RParen | Token::RBracket, _) => limit = outer.pop().unwrap_or(Limit::None),
            (_, Keyword::SELECT) => limit = Limit::None,
            (_, Keyword::LIMIT) if limit == Limit::By => token.token = Token::Comma,
            (_, Keyword::LIMIT) => limit = Limit::Rows,
            (_, Keyword::BY) if limit == Limit::Rows => limit = Limit::By,
            _ => {}
        }
    }
}

/// Makes `WITH a AS (SELECT 5)` of `WITH 5 AS a`.
fn name_values(tokens: Vec<TokenWithSpan>) -> Vec<TokenWithSpan> {
    let values = named_values(&tokens);
    if values.is_empty() {
        return tokens;
    }
    let names: HashMap<usize, usize> = values.iter().map(|v| (v.start, v.name)).collect();
    let ends: HashSet<usize> = values.iter().map(|v| v.end).collect();
    let mut settled = Vec::with_capacity(tokens.len() + 4 * values.len());
    let mut in_name = false;
    for (i, token) in tokens.iter().enumerate() {
        let same_place = |new| TokenWithSpan::new(new, token.span);
        if let Some(name) = names.get(&i).and_then(|&name| tokens.get(name)) {
            settled.push(name.clone());
            settled.push(same_place(Token::make_keyword("AS")));
            settled.push(same_place(Token::LParen));
            settled.push(same_place(Token::make_keyword("SELECT")));
        }
        // From `AS` to the comma or the `SELECT` there is the name alone.
        if ends.contains(&i) {
            settled.push(same_place(Token::RParen));
            in_name = true;
        } else if in_name && matches!(token.token, Token::Word(_)) {
            in_name = false;
        } else {
            settled.push(token.clone());
        }
    }
    settled
}

/// The tokens `start..end` are a value, `AS` stands at `end` and its name at
/// `name`.
struct NamedValue {
    start: usize,
    end: usize,
    name: usize,
}

/// What makes `WITH` a part of the clause before it, such as `WITH TOTALS`.
const NAMES_NOTHING: [Keyword; 6] = [
    Keyword::TOTALS,
    Keyword::ROLLUP,
    Keyword::CUBE,
    Keyword::FILL,
    Keyword::TIES,
    Keyword::TIME,
];

/// One `WITH` whose `SELECT` has not come yet.
struct With {
    /// How many brackets are open around it.
    depth: usize,
    /// Where the current one of its items begins.
    start: usize,
}

fn named_values(tokens: &[TokenWithSpan]) -> Vec<NamedValue> {
    let mut values = Vec::new();
    let mut open: Vec<With> = Vec::new();
    let mut depth = 0_usize;
    for (i, token) in tokens.iter().enumerate() {
        let word = keyword(token);
        match token.token {
            Token::LParen | Token::LBracket => depth += 1,
            Token::RParen | Token::RBracket => {
                depth = depth.saturating_sub(1);
                open.pop_if(|with| with.depth > depth);
            }
            _ if word == Keyword::WITH => open.push(With {
                depth,
                start: i + 1,
            }),
            _ if NAMES_NOTHING.contains(&word)
                && matches!(&tokens[..i], [.., with] if keyword(with) == Keyword::WITH) =>
            {
                open.pop();
            }
            _ if token.token == Token::Comma || word == Keyword::SELECT => {
                let Some(with) = open.last_mut().filter(|with| with.depth == depth) else {
                    continue;
                };
                if let [_, .., as_, name] = &tokens[with.start..i]
                    && keyword(as_) == Keyword::AS
                    && matches!(name.token, Token::Word(_))
                {
                    values.push(NamedValue {
                        start: with.start,
                        end: i - 2,
                        name: i - 1,
                    });
                }
                with.start = i + 1;
                if word == Keyword::SELECT {
                    open.pop();
                }
            }
            _ => {}
        }
    }
    values
}

#[cfg(test)]
#[path = "settle_tests.rs"]
mod tests;
