//! The rows of an answer in JSON, one at a time and straight into the output.
//!
//! A row is an array, so a value tells by itself whether it is NULL, a yes or
//! no, a text or a nested value. The type of its column adds what JSON has no
//! shape for: a date, the exact digits of a decimal, and what fills up a text
//! of a fixed size.

use std::borrow::Cow;

use serde_json::value::RawValue;

use crate::EngineError;
use crate::executor::{Fetched, Format, Sink, Writer};
use crate::limits::{Cell, Limits};
use crate::moment::{datetime, without_zero_fraction, zoned};
use crate::template::is_valid_date;

/// What a column holds. Each engine reads it from the names of its own types.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    /// Of up to 64 bits.
    Integer,
    /// A decimal, or an integer of more than 64 bits: the digits are the value.
    Digits,
    Float,
    Date,
    DateTime,
    /// A time with its zone after it.
    Zoned,
    /// A time of day.
    Time,
    /// A list or an object. Presto sends it as a text that is laid out in lines.
    Nested,
    /// A text that is filled up to its size with this character.
    Padded(char),
    /// Text, a nested value, and any type newer than the engine's table.
    Other,
}

/// One row of an answer, or the last that is read of it.
pub(crate) enum Row<'r> {
    /// A JSON array.
    Whole(Cow<'r, str>),
    /// Longer than what may be held of one row.
    TooLong,
}

/// Where the rows of one answer go.
pub(crate) struct Rows<'s> {
    writer: Writer<'s>,
    format: Format,
    kinds: Vec<Kind>,
    page_rows: Option<u64>,
    written: u64,
    has_next: bool,
}

impl<'s> Rows<'s> {
    /// `page_rows` is set for an explorer page, whose query asks for one row
    /// more than the page holds.
    pub(crate) fn new(
        names: &[String],
        kinds: Vec<Kind>,
        limits: Limits,
        sink: Sink<'s>,
        page_rows: Option<u64>,
    ) -> Result<Self, EngineError> {
        Ok(Self {
            format: sink.format(),
            writer: sink.writer(limits, names.iter().map(String::as_str))?,
            kinds,
            page_rows,
            written: 0,
            has_next: false,
        })
    }

    /// Returns false when the output is cut: stop reading rows.
    pub(crate) fn write(&mut self, row: &Row<'_>) -> Result<bool, EngineError> {
        // The row past a full page is read, so the answer ends and its
        // connection serves the next query, but not written.
        if self.page_rows == Some(self.written) {
            self.has_next = true;
            return Ok(true);
        }
        self.written += 1;
        if !self.writer.begin_row() {
            return Ok(false);
        }
        match row {
            Row::Whole(line) => write_cells(line, &self.kinds, self.format, &mut self.writer)?,
            Row::TooLong => self.writer.drop_row(),
        }
        Ok(self.writer.end_row())
    }

    pub(crate) fn finish(self) -> Fetched {
        Fetched {
            output: self.writer.finish(),
            has_next: self.has_next,
        }
    }
}

/// Writes the cells of one row. A value that is not what its column's type
/// says fails the query rather than writing a wrong cell.
fn write_cells(
    line: &str,
    kinds: &[Kind],
    format: Format,
    writer: &mut Writer<'_>,
) -> Result<(), EngineError> {
    let row: Option<Vec<&RawValue>> = serde_json::from_str(line).ok();
    let row = row.filter(|row| row.len() == kinds.len());
    let written = row.and_then(|row| {
        row.iter().zip(kinds).try_for_each(|(value, kind)| {
            with_cell(value.get(), *kind, format, |cell| writer.cell(cell))
        })
    });
    written.ok_or_else(|| {
        tracing::warn!("a row could not be read");
        EngineError::ColumnUnreadable
    })
}

/// Reads one JSON value and hands the cell to `write`.
fn with_cell<R>(
    value: &str,
    kind: Kind,
    format: Format,
    write: impl FnOnce(Cell<'_>) -> R,
) -> Option<R> {
    let unescaped: String;
    let mut buf = String::new();
    let cell = match value.as_bytes().first()? {
        b'n' => Cell::Null,
        b't' => Cell::Bool(true),
        b'f' => Cell::Bool(false),
        b'[' | b'{' => Cell::Text(value),
        b'"' => {
            // Only a text with an escape in it is copied.
            let text = match serde_json::from_str(value) {
                Ok(borrowed) => borrowed,
                Err(_) => {
                    unescaped = serde_json::from_str(value).ok()?;
                    unescaped.as_str()
                }
            };
            text_cell(text, kind, format, &mut buf)?
        }
        _ => number(value, kind)?,
    };
    Some(write(cell))
}

fn text_cell<'c>(
    text: &'c str,
    kind: Kind,
    format: Format,
    buf: &'c mut String,
) -> Option<Cell<'c>> {
    Some(match kind {
        // A number may stand in quotes, and what is not one always does.
        Kind::Integer | Kind::Digits | Kind::Float => number(text, kind)?,
        Kind::Date if is_valid_date(text) => Cell::Date(text),
        Kind::DateTime => {
            let text = without_zero_fraction(text);
            datetime(text, format, buf).map_or(Cell::Text(text), Cell::DateTime)
        }
        Kind::Zoned => Cell::Text(zoned(text, format, buf)),
        Kind::Time => Cell::Text(without_zero_fraction(text)),
        Kind::Nested => Cell::Text(in_one_line(text, buf)),
        Kind::Padded(filler) => Cell::Text(text.trim_end_matches(filler)),
        Kind::Date | Kind::Other => Cell::Text(text),
    })
}

/// A JSON text without the blanks between its parts.
fn in_one_line<'c>(text: &str, buf: &'c mut String) -> &'c str {
    let mut place = Place::default();
    for c in text.chars() {
        if place.in_text || !c.is_ascii_whitespace() {
            buf.push(c);
        }
        place.pass(c);
    }
    buf
}

/// Where in a JSON text the reading stands.
#[derive(Default)]
pub(crate) struct Place {
    /// How many lists and objects are open.
    pub(crate) depth: usize,
    in_text: bool,
    is_escaped: bool,
}

impl Place {
    pub(crate) fn pass(&mut self, c: char) {
        match c {
            _ if self.is_escaped => self.is_escaped = false,
            '\\' => self.is_escaped = self.in_text,
            '"' => self.in_text = !self.in_text,
            _ if self.in_text => {}
            '[' | '{' => self.depth += 1,
            ']' | '}' => self.depth = self.depth.saturating_sub(1),
            _ => {}
        }
    }
}

fn number(digits: &str, kind: Kind) -> Option<Cell<'_>> {
    let float = || digits.parse().ok().map(Cell::Float);
    match kind {
        Kind::Digits => Some(Cell::Decimal(digits)),
        Kind::Float => float(),
        _ => {
            let integer = digits.parse().map(Cell::Int);
            let integer = integer.or_else(|_| digits.parse().map(Cell::UInt));
            integer.ok().or_else(|| any_number(digits))
        }
    }
}

/// A column that takes values of any type may hold any number. The digits that
/// a float would not give back are of a decimal, or of an integer of more than
/// 64 bits.
fn any_number(digits: &str) -> Option<Cell<'_>> {
    let number: f64 = digits.parse().ok()?;
    let is_float = digits.contains('e') || (digits.contains('.') && number.to_string() == digits);
    Some(if is_float {
        Cell::Float(number)
    } else {
        Cell::Decimal(digits)
    })
}
