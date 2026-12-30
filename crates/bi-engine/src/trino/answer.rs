//! The answer to one query, read through as many documents as the server cuts
//! it into. An error may stand in any of them, after rows that were read.

use crate::EngineError;
use crate::http::rows::Row;
use crate::trino::document::{Document, Found};
use crate::trino::session::Session;

pub(crate) struct Answer {
    pub(crate) names: Vec<String>,
    /// The type of each column, as the server writes it.
    pub(crate) types: Vec<String>,
    session: Session,
    document: Document,
    /// What was found on the way to the names of the columns.
    found: Option<Found>,
    is_cut: bool,
}

impl Answer {
    /// Sends the query and reads up to its first row. `max_row` is the most
    /// that is held of one row, besides what arrived together with its end.
    pub(super) async fn open(
        session: Session,
        sql: &str,
        max_row: usize,
    ) -> Result<Self, EngineError> {
        let document = Document::new(session.start(sql).await?, max_row);
        let mut answer = Self {
            names: Vec::new(),
            types: Vec::new(),
            session,
            document,
            found: None,
            is_cut: false,
        };
        answer.found = Some(answer.advance().await?);
        if answer.names.is_empty() {
            tracing::warn!("project database answered without columns");
            return Err(EngineError::SourceUnavailable);
        }
        Ok(answer)
    }

    /// The next row, or `None` after the last. Text that is not UTF-8 is
    /// repaired.
    pub(crate) async fn row(&mut self) -> Result<Option<Row<'_>>, EngineError> {
        if self.is_cut {
            return Ok(None);
        }
        let found = match self.found.take() {
            Some(found) => found,
            None => self.advance().await?,
        };
        Ok(match found {
            Found::Row(row) => {
                let text = self.document.text(&row);
                Some(Row::Whole(String::from_utf8_lossy(text)))
            }
            Found::Cut => {
                self.is_cut = true;
                Some(Row::TooLong)
            }
            Found::Rows | Found::End => None,
        })
    }

    /// On to the next row, or to the end of the last document.
    async fn advance(&mut self) -> Result<Found, EngineError> {
        loop {
            match self.document.next().await? {
                Found::Rows => self.learn()?,
                Found::End => {
                    self.learn()?;
                    match self.session.next().await? {
                        Some(response) => self.document.turn_to(response),
                        None => return Ok(Found::End),
                    }
                }
                row => return Ok(row),
            }
        }
    }

    /// Takes in what stands around the rows. It is read before they are, so a
    /// query that is left among them is stopped where the server is by then.
    fn learn(&mut self) -> Result<(), EngineError> {
        let around = self.document.around()?;
        self.session.continue_at(around.next_uri.as_deref())?;
        if let Some(failure) = around.error {
            return Err(refused(&failure.error_name));
        }
        if self.names.is_empty()
            && let Some(columns) = around.columns
        {
            let columns = columns.into_iter().map(|c| (c.name, c.type_name));
            (self.names, self.types) = columns.unzip();
        }
        Ok(())
    }
}

/// The message of an error quotes the query, with the values in it, so only its
/// name is logged. Presto has one name for most of what a query can be wrong in.
fn refused(name: &str) -> EngineError {
    tracing::info!(name, "database refused the query");
    match name {
        "EXCEEDED_TIME_LIMIT" => EngineError::QueryTimeout,
        "CATALOG_NOT_AVAILABLE"
        | "CATALOG_NOT_FOUND"
        | "CATALOG_UNAVAILABLE"
        | "NO_NODES_AVAILABLE"
        | "QUERY_QUEUE_FULL"
        | "SCHEMA_NOT_FOUND"
        | "SERVER_SHUTTING_DOWN"
        | "SERVER_STARTING_UP" => EngineError::SourceUnavailable,
        _ => EngineError::QueryFailed,
    }
}
