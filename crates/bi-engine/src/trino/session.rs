//! One server as a project reaches it. A query is the body of a request whose
//! headers say who asks and where the tables are. The answer comes in
//! documents, each of which names the next, and the server works on a query
//! only while they are asked for.

use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{CONTENT_TYPE, RETRY_AFTER};
use reqwest::{Method, Request, Response, Url};
use tokio::runtime::Handle;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio::time::{Instant, sleep, timeout, timeout_at};

use crate::EngineError;
use crate::http::{self, Address};
use crate::source::SourceKind;
use crate::template::{comment_end, quoted_end};
use crate::trino::dialect::place;

/// Where a query is sent to.
const STATEMENT: &str = "/v1/statement";

/// What stands before a server answers in its place while it starts again. The
/// protocol asks for a wait of up to this long, and a start takes seconds.
const RETRY_WAIT: Duration = Duration::from_millis(100);
const MAX_TRIES: u32 = 50;

/// How long a server has to say that it stopped a query.
const CANCEL_WAIT: Duration = Duration::from_secs(5);

/// A project's way to its server. Cloning shares the same connections.
#[derive(Debug, Clone)]
pub(crate) struct Client(Arc<Inner>);

#[derive(Debug)]
struct Inner {
    http: reqwest::Client,
    /// What every request repeats. The password is in a header that `Debug`
    /// does not show.
    request: Request,
    /// One for every query that may run at once.
    slots: Arc<Semaphore>,
}

impl Client {
    /// Connects on the first query. `db_name` is the catalog and the schema of
    /// a table that a query names alone.
    pub(crate) fn new(
        address: Address,
        kind: SourceKind,
        db_name: &str,
        max_connections: u32,
        timeout: Duration,
    ) -> Result<Self, EngineError> {
        let Address {
            mut url,
            user,
            password,
        } = address;
        // Presto takes a password that anyone on the way could read, and no
        // server is told of a path before its own.
        let is_usable = url.path() == "/" && (password.is_none() || url.scheme() == "https");
        let place = place(db_name).filter(|_| is_usable);
        let (catalog, schema) = place.ok_or(EngineError::SourceNotConfigured)?;
        url.set_path(STATEMENT);

        let header = |name: &str| match kind {
            SourceKind::Presto => format!("x-presto-{name}"),
            _ => format!("x-trino-{name}"),
        };
        let http = http::client(timeout)?;
        let mut request = http
            .post(url)
            .header(CONTENT_TYPE, "text/plain; charset=utf-8")
            .header(header("user"), &user)
            .header(header("source"), "mijhar")
            // Older servers do not find a name here that has capital letters.
            .header(header("catalog"), catalog.to_ascii_lowercase())
            .header(header("schema"), schema.to_ascii_lowercase())
            // Without it a time is cut at its milliseconds.
            .header(header("client-capabilities"), "PARAMETRIC_DATETIME");
        if kind == SourceKind::Presto {
            request = request.header(header("session"), "offset_clause_enabled=true");
        }
        if password.is_some() {
            request = request.basic_auth(user, password);
        }
        let request = request
            .build()
            .map_err(|_| EngineError::SourceNotConfigured)?;
        let slots = usize::try_from(max_connections).unwrap_or(usize::MAX);
        let slots = Semaphore::new(slots.clamp(1, Semaphore::MAX_PERMITS));
        Ok(Self(Arc::new(Inner {
            http,
            request,
            slots: Arc::new(slots),
        })))
    }

    /// A turn on the project's server, waiting no later than `deadline`.
    pub(crate) async fn acquire(&self, deadline: Instant) -> Result<Session, EngineError> {
        let slot = Arc::clone(&self.0.slots).acquire_owned();
        match timeout_at(deadline, slot).await {
            Ok(Ok(slot)) => Ok(Session {
                client: self.clone(),
                slot: Some(slot),
                next: None,
            }),
            _ => Err(EngineError::SourceUnavailable),
        }
    }

    /// Starts no other query. Those that run go on to their end.
    pub(crate) fn close(&self) {
        self.0.slots.close();
    }
}

impl Inner {
    fn request(&self, method: Method, url: Url) -> Result<Request, EngineError> {
        let mut request = copy(&self.request)?;
        *request.method_mut() = method;
        *request.url_mut() = url;
        Ok(request)
    }

    /// Sends a request until the server itself answers it. Either kind may be
    /// repeated: a query that is only sent has not begun, and a document is the
    /// same each time.
    async fn send(&self, request: &Request) -> Result<Response, EngineError> {
        let mut tries = 0;
        loop {
            let sent = self.http.execute(copy(request)?).await;
            let response = sent.map_err(|error| http::unavailable(&error))?;
            tries += 1;
            let status = response.status().as_u16();
            let wait = match status {
                200 => return Ok(response),
                429 if tries < MAX_TRIES => asked_wait(&response).unwrap_or(RETRY_WAIT),
                502..=504 if tries < MAX_TRIES => RETRY_WAIT,
                _ => {
                    tracing::warn!(status, "project database did not take the request");
                    return Err(EngineError::SourceUnavailable);
                }
            };
            drop(response);
            sleep(wait).await;
        }
    }
}

/// A query without the `;` after it, which these servers do not take. The guard
/// lets nothing but comments stand behind one.
fn without_end(sql: &str) -> &str {
    let mut at = 0;
    while let Some(byte) = sql.as_bytes().get(at) {
        if *byte == b';' {
            break;
        }
        // Both kinds cut a text at the same places.
        let kind = SourceKind::Trino;
        let end = quoted_end(sql, at, kind).or_else(|| comment_end(sql, at, kind));
        at = end.unwrap_or(at + 1);
    }
    sql.get(..at).unwrap_or(sql).trim_end()
}

/// Only a request with a streamed body cannot be copied.
fn copy(request: &Request) -> Result<Request, EngineError> {
    request.try_clone().ok_or(EngineError::Unavailable)
}

fn asked_wait(response: &Response) -> Option<Duration> {
    let seconds = response.headers().get(RETRY_AFTER)?.to_str().ok()?;
    seconds.parse().ok().map(Duration::from_secs)
}

/// One of the queries that may run at once, from when it is sent to its last
/// document. Dropped before that, it has the server stop.
pub(crate) struct Session {
    client: Client,
    slot: Option<OwnedSemaphorePermit>,
    /// Where the next document is; `None` before the first and after the last.
    next: Option<Url>,
}

impl Session {
    /// Sends a query and waits for the first document.
    pub(super) async fn start(&self, sql: &str) -> Result<Response, EngineError> {
        let mut request = copy(&self.client.0.request)?;
        *request.body_mut() = Some(without_end(sql).to_owned().into());
        self.client.0.send(&request).await
    }

    /// Notes where the next document is, or that there is none. A server names
    /// itself in the address as it knows itself, which is not always how it is
    /// reached. So only the path is taken from it, and the account goes to no
    /// address but its own.
    pub(super) fn continue_at(&mut self, address: Option<&str>) -> Result<(), EngineError> {
        self.next = match address {
            Some(address) => {
                let mut url = self.client.0.request.url().clone();
                let named = url.join(address);
                let named = named.map_err(|_| EngineError::SourceUnavailable)?;
                url.set_path(named.path());
                url.set_query(named.query());
                Some(url)
            }
            None => None,
        };
        Ok(())
    }

    /// The next document, once the server has it; `None` after the last.
    pub(super) async fn next(&self) -> Result<Option<Response>, EngineError> {
        let Some(url) = &self.next else {
            return Ok(None);
        };
        let request = self.client.0.request(Method::GET, url.clone())?;
        self.client.0.send(&request).await.map(Some)
    }
}

/// A server keeps the rows of a query that nobody asks for, and the memory they
/// are in, for five minutes. So it is told, and the next query of the project
/// waits until it has stopped this one.
impl Drop for Session {
    fn drop(&mut self) {
        let Some(url) = self.next.take() else {
            return;
        };
        let request = self.client.0.request(Method::DELETE, url);
        let (Ok(request), Ok(runtime)) = (request, Handle::try_current()) else {
            return;
        };
        let stopping = self.client.0.http.execute(request);
        let slot = self.slot.take();
        runtime.spawn(async move {
            // Whatever it answers, there is nothing more to do about it.
            let _ = timeout(CANCEL_WAIT, stopping).await;
            drop(slot);
        });
    }
}

#[cfg(test)]
mod tests {
    use reqwest::header::AUTHORIZATION;

    use super::*;
    use crate::http::fake_server::{Server, refused, said, serve};

    const TIMEOUT: Duration = Duration::from_secs(10);

    fn open(port: u16, user: &str, password: Option<&str>, db_name: &str) -> Option<Client> {
        let address = Address::from_fields("127.0.0.1", port, user, password).unwrap();
        Client::new(address, SourceKind::Trino, db_name, 1, TIMEOUT).ok()
    }

    fn client(server: &Server) -> Client {
        open(server.port, "reader", None, "hive.sales").unwrap()
    }

    #[test]
    fn a_password_goes_over_tls_alone() {
        for (port, password, is_open) in [
            (8443, Some("p@ss"), true),
            (443, None, true),
            (8080, None, true),
            (8080, Some("p@ss"), false),
        ] {
            let client = open(port, "reader", password, "hive.sales");
            assert_eq!(client.is_some(), is_open, "{port}");
            let header = client.and_then(|client| {
                let headers = client.0.request.headers();
                Some(headers.get(AUTHORIZATION)?.to_str().unwrap().to_owned())
            });
            // `reader:p@ss`
            let expected = password.map(|_| "Basic cmVhZGVyOnBAc3M=".to_owned());
            assert_eq!(header, expected.filter(|_| is_open), "{port}");
        }
        for (url, is_open) in [
            ("https://reader:secret@db.example:8443", true),
            ("http://reader@db.example:8080/", true),
            ("http://reader:secret@db.example:8080", false),
            ("https://reader:secret@db.example/trino", false),
        ] {
            let address = Address::from_url(url).unwrap();
            let client = Client::new(address, SourceKind::Trino, "hive.sales", 1, TIMEOUT);
            assert_eq!(client.is_ok(), is_open, "{url}");
        }
    }

    #[test]
    fn a_name_that_a_header_cannot_hold_is_told_before_any_request() {
        assert!(open(8080, "reader", None, "Hive.Sales").is_some());
        for (user, db_name) in [
            ("قارئ", "hive.sales"),
            ("a\nb", "hive.sales"),
            ("reader", "hive"),
            ("reader", ".sales"),
            ("reader", "hive.مبيعات"),
        ] {
            assert!(open(8080, user, None, db_name).is_none(), "{db_name}");
        }
    }

    #[test]
    fn a_query_is_sent_without_the_sign_that_ends_it() {
        for (sql, sent) in [
            ("SELECT 1", "SELECT 1"),
            ("SELECT 1 ;\n", "SELECT 1"),
            ("SELECT 1; -- one;", "SELECT 1"),
            ("SELECT 1 /* a; */ ; /* b */", "SELECT 1 /* a; */"),
            (
                "SELECT ';'';' AS \"a;\"\"b\" -- c;\nFROM t;",
                "SELECT ';'';' AS \"a;\"\"b\" -- c;\nFROM t",
            ),
            ("SELECT 'م;ب' -- د", "SELECT 'م;ب' -- د"),
        ] {
            assert_eq!(without_end(sql), sent);
        }
    }

    #[tokio::test]
    async fn a_request_is_repeated_while_something_else_answers_for_the_server() {
        let busy = || refused("429 Too Many Requests\r\nRetry-After: 0");
        let server = serve(&[
            refused("503 Starting"),
            busy(),
            said("{}"),
            busy(),
            said(""),
        ]);
        let client = client(&server);
        let mut session = client.acquire(Instant::now() + TIMEOUT).await.unwrap();
        session.start("SELECT 1 ;\n").await.unwrap();
        session
            .continue_at(Some("/v1/statement/queued/a/1"))
            .unwrap();
        session.next().await.unwrap().unwrap();
        session.continue_at(None).unwrap();
        assert!(session.next().await.unwrap().is_none());

        let requests = server.requests.lock().unwrap();
        let [posts @ .., first, second] = requests.as_slice() else {
            panic!("{requests:?}");
        };
        assert_eq!(posts.len(), 3);
        for post in posts {
            assert!(post.starts_with("POST /v1/statement HTTP/1.1\r\n"));
            assert!(post.ends_with("\r\n\r\nSELECT 1"), "{post}");
        }
        for get in [first, second] {
            assert!(get.starts_with("GET /v1/statement/queued/a/1 HTTP/1.1\r\n"));
        }
    }

    /// The server names itself by an address that is not the project's.
    #[tokio::test]
    async fn a_query_left_early_is_stopped_and_keeps_its_turn_until_then() {
        let server = serve(&[said("{}"), refused("204 No Content")]);
        let client = client(&server);
        let mut session = client.acquire(Instant::now() + TIMEOUT).await.unwrap();
        session.start("SELECT 1").await.unwrap();
        let next = "https://10.0.0.1:9/v1/statement/queued/a/1?slug=b";
        session.continue_at(Some(next)).unwrap();
        drop(session);
        assert_eq!(client.0.slots.available_permits(), 0);

        client.acquire(Instant::now() + TIMEOUT).await.unwrap();
        let requests = server.requests.lock().unwrap();
        let stop = "DELETE /v1/statement/queued/a/1?slug=b HTTP/1.1\r\n";
        assert!(requests[1].starts_with(stop), "{}", requests[1]);
        assert!(requests[1].contains("x-trino-user: reader\r\n"));
    }
}
