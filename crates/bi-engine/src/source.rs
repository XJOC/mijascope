//! Project databases: which engine each one runs on, and one connection pool
//! per project, opened on the first query and dropped when the project
//! changes, along with the project's catalog. The `match` on `SourceKind` here is the only place outside an
//! engine folder that knows which engine it is talking to.

use std::collections::HashMap;
use std::collections::hash_map::Entry as Slot;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use sqlx::mysql::MySqlPool;
use sqlx::postgres::PgPool;
use sqlx::sqlite::SqlitePool;
use tokio::time::Instant;

use crate::EngineError;
use crate::executor::{Fetched, Sink};
use crate::explorer::Catalog;
use crate::http::{self, Address};
use crate::limits::Limits;
use crate::template::Rendered;
use crate::{clickhouse, mysql, postgres, sqlite, trino};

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

/// What the engine needs to know about a project. The server fills it from
/// the project row; the engine does not know `bi-store`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectSource {
    pub id: i64,
    pub kind: SourceKind,
    pub connection: Connection,
    /// The only database the project's queries may name. For PostgreSQL the
    /// connection URL names the database, so this is the only schema. SQLite
    /// has the one file, whose own name is `main`. Trino and Presto keep their
    /// schemas in catalogs, so this is `catalog.schema`.
    pub db_name: String,
    pub max_connections: u32,
    pub limits: Limits,
    pub query_timeout: Duration,
}

/// A database password. `Debug` hides it and there is no `Serialize`, so it
/// cannot reach a log line or a response by accident.
#[derive(Clone, PartialEq, Eq)]
pub struct Password(String);

impl Password {
    pub fn new(password: String) -> Self {
        Self(password)
    }
}

impl std::fmt::Debug for Password {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Password(..)")
    }
}

/// How a project's database is reached.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Connection {
    /// Name of the environment variable that holds the connection URL.
    EnvUrl(String),
    /// The fields are used one by one, never joined into a URL, so a password
    /// with `@` or `/` works and no string holds it with the rest. A missing
    /// password means the project is not configured yet, except on Trino and
    /// Presto, which may know who asks by the name alone.
    Fields {
        host: String,
        port: u16,
        user: String,
        password: Option<Password>,
    },
}

/// A project's pool. Cloning shares the same connections.
#[derive(Debug, Clone)]
pub(crate) enum Pool {
    MySql(MySqlPool),
    Postgres(PgPool),
    Sqlite(SqlitePool),
    ClickHouse(clickhouse::session::Client),
    Trino(trino::session::Client),
}

impl Pool {
    /// Runs the rendered query and writes its rows into `sink`. Stops at
    /// `deadline` even if the server has not stopped the query. `page_rows`
    /// is set for an explorer page, whose query asks for one extra row.
    pub(crate) async fn read(
        &self,
        rendered: &Rendered,
        limits: Limits,
        sink: Sink<'_>,
        page_rows: Option<u64>,
        deadline: Instant,
    ) -> Result<Fetched, EngineError> {
        match self {
            Self::MySql(pool) => {
                mysql::read::read(pool, rendered, limits, sink, page_rows, deadline).await
            }
            Self::Postgres(pool) => {
                postgres::read::read(pool, rendered, limits, sink, page_rows, deadline).await
            }
            Self::Sqlite(pool) => {
                sqlite::read::read(pool, rendered, limits, sink, page_rows, deadline).await
            }
            Self::ClickHouse(client) => {
                clickhouse::read::read(client, rendered, limits, sink, page_rows, deadline).await
            }
            Self::Trino(client) => {
                trino::read::read(client, rendered, limits, sink, page_rows, deadline).await
            }
        }
    }

    async fn catalog(&self, db_name: &str, deadline: Instant) -> Result<Catalog, EngineError> {
        match self {
            Self::MySql(pool) => mysql::catalog::load(pool, db_name, deadline).await,
            Self::Postgres(pool) => postgres::catalog::load(pool, db_name, deadline).await,
            Self::Sqlite(pool) => sqlite::catalog::load(pool, deadline).await,
            Self::ClickHouse(client) => clickhouse::catalog::load(client, db_name, deadline).await,
            Self::Trino(client) => trino::catalog::load(client, db_name, deadline).await,
        }
    }

    /// Whether `db_name` is there, asked where a query that names no table
    /// does not tell.
    pub(crate) async fn check_db_name(
        &self,
        db_name: &str,
        deadline: Instant,
    ) -> Result<(), EngineError> {
        match self {
            Self::Trino(client) => trino::catalog::check(client, db_name, deadline).await,
            Self::MySql(_) | Self::Postgres(_) | Self::Sqlite(_) | Self::ClickHouse(_) => Ok(()),
        }
    }

    async fn close(&self) {
        match self {
            Self::MySql(pool) => pool.close().await,
            Self::Postgres(pool) => pool.close().await,
            Self::Sqlite(pool) => pool.close().await,
            Self::ClickHouse(client) => client.close(),
            Self::Trino(client) => client.close(),
        }
    }
}

/// How long a project's catalog is used before it is read again. Short, so a
/// new table shows up soon without a restart.
const CATALOG_TTL: Duration = Duration::from_secs(60);

/// How long a catalog read that failed stands for a caller that can do
/// without the catalog, so a database that is down is not asked again at once.
const FAILED_READ_TTL: Duration = Duration::from_secs(60);

/// One pool per project. The map holds at most one entry per project the
/// server has queried, so its size is bounded by the project count, and each
/// catalog by the limits in the engine's catalog reader.
#[derive(Debug, Default)]
pub struct Sources {
    entries: Mutex<HashMap<i64, Entry>>,
    /// Numbers every opened pool, so a catalog read through a pool that was
    /// invalidated meanwhile is not kept for the new one.
    opened: AtomicU64,
}

#[derive(Debug)]
struct Entry {
    pool: Pool,
    opened: u64,
    catalog: Option<(Instant, Arc<Catalog>)>,
    /// When `catalog_noting_failure` last failed.
    failed_at: Option<Instant>,
}

impl Sources {
    pub fn new() -> Self {
        Self::default()
    }

    /// The project's pool, opened on first use with the project's current
    /// settings. Opening does not connect: the first query does.
    pub(crate) fn pool(&self, project: &ProjectSource) -> Result<Pool, EngineError> {
        self.with_entry(project, |entry| entry.pool.clone())
    }

    /// The project's catalog: the kept copy while it is fresh, else read
    /// through the project's pool.
    pub(crate) async fn catalog(
        &self,
        project: &ProjectSource,
        deadline: Instant,
    ) -> Result<Arc<Catalog>, EngineError> {
        let now = Instant::now();
        let (pool, opened, kept) = self.with_entry(project, |entry| {
            let kept = entry
                .catalog
                .as_ref()
                .filter(|(read_at, _)| now.duration_since(*read_at) < CATALOG_TTL)
                .map(|(_, catalog)| Arc::clone(catalog));
            (entry.pool.clone(), entry.opened, kept)
        })?;
        if let Some(catalog) = kept {
            return Ok(catalog);
        }
        let catalog = Arc::new(pool.catalog(&project.db_name, deadline).await?);
        if let Some(entry) = self.lock().get_mut(&project.id)
            && entry.opened == opened
        {
            entry.catalog = Some((Instant::now(), Arc::clone(&catalog)));
            entry.failed_at = None;
        }
        Ok(catalog)
    }

    /// Frees the catalogs no caller would be given any more. The server calls
    /// this every few seconds, so they do not wait in memory for the next read.
    pub fn drop_expired_catalogs(&self) {
        let now = Instant::now();
        for entry in self.lock().values_mut() {
            entry
                .catalog
                .take_if(|(read_at, _)| now.duration_since(*read_at) >= CATALOG_TTL);
        }
    }

    /// `catalog`, remembering a failure. The memory is part of the project's
    /// entry: one per project, and gone when the project changes.
    pub(crate) async fn catalog_noting_failure(
        &self,
        project: &ProjectSource,
        deadline: Instant,
    ) -> Result<Arc<Catalog>, EngineError> {
        let opened = self.with_entry(project, |entry| entry.opened)?;
        let result = self.catalog(project, deadline).await;
        if result.is_err()
            && let Some(entry) = self.lock().get_mut(&project.id)
            && entry.opened == opened
        {
            entry.failed_at = Some(Instant::now());
        }
        result
    }

    /// True for a minute after such a read of the project's catalog failed.
    pub(crate) fn failed_lately(&self, project_id: i64) -> bool {
        self.lock()
            .get(&project_id)
            .and_then(|entry| entry.failed_at)
            .is_some_and(|at| at.elapsed() < FAILED_READ_TTL)
    }

    /// Runs `f` on the project's entry, opening its pool first if needed.
    fn with_entry<T>(
        &self,
        project: &ProjectSource,
        f: impl FnOnce(&mut Entry) -> T,
    ) -> Result<T, EngineError> {
        let mut entries = self.lock();
        let entry = match entries.entry(project.id) {
            Slot::Occupied(slot) => slot.into_mut(),
            Slot::Vacant(slot) => slot.insert(Entry {
                pool: open(project)?,
                opened: self.opened.fetch_add(1, Ordering::Relaxed),
                catalog: None,
                failed_at: None,
            }),
        };
        Ok(f(entry))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<i64, Entry>> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Forgets the project's pool and catalog at once, so the next query opens a new one
    /// with the project's new settings. The returned future closes the old
    /// pool: idle connections at once, running queries when they end (each
    /// within its timeout). A caller that must not wait can spawn it.
    pub fn invalidate(&self, project_id: i64) -> impl Future<Output = ()> + Send + use<> {
        let removed = self.lock().remove(&project_id);
        async move {
            if let Some(entry) = removed {
                entry.pool.close().await;
            }
        }
    }
}

fn open(project: &ProjectSource) -> Result<Pool, EngineError> {
    match project.kind {
        SourceKind::MySql => {
            // The catalog and the guard read `db_name`, so the connection
            // must use it too, whatever database the URL names, if any.
            let options = connect_options(
                project,
                mysql::session::connect_options,
                |host, port, user, password| {
                    Ok(mysql::session::field_options(host, port, user, password))
                },
            )?
            .database(&project.db_name);
            Ok(Pool::MySql(mysql::session::pool(
                options,
                project.max_connections,
                project.query_timeout,
            )))
        }
        // The URL names the database; `db_name` is the schema, which goes
        // into the session's search path.
        SourceKind::Postgres => Ok(Pool::Postgres(postgres::session::pool(
            postgres::session::connect_options(&url_alone(project)?)?,
            project.max_connections,
            project.query_timeout,
            &project.db_name,
        ))),
        // The file is the database, so nothing else names one.
        SourceKind::Sqlite => Ok(Pool::Sqlite(sqlite::session::pool(
            sqlite::session::connect_options(&url_alone(project)?, project.query_timeout)?,
            project.max_connections,
        ))),
        SourceKind::ClickHouse => Ok(Pool::ClickHouse(clickhouse::session::Client::new(
            connect_options(project, Address::from_url, |host, port, user, password| {
                Address::from_fields(host, port, user, Some(password))
            })?,
            &project.db_name,
            project.max_connections,
            project.query_timeout,
        )?)),
        SourceKind::Trino | SourceKind::Presto => {
            let address = match &project.connection {
                Connection::EnvUrl(key) => Address::from_url(&env_url(project, key)?),
                Connection::Fields {
                    host,
                    port,
                    user,
                    password,
                } => {
                    let password = password.as_ref().map(|password| password.0.as_str());
                    Address::from_fields(host, *port, user, password)
                }
            };
            Ok(Pool::Trino(trino::session::Client::new(
                address?,
                project.kind,
                &project.db_name,
                project.max_connections,
                project.query_timeout,
            )?))
        }
    }
}

/// Startup verification and pool creation must use identical, unmodified bytes.
pub fn resolve_env_url(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

/// The URL in the project's environment variable. Neither the variable's name
/// nor anything else about the connection goes into an error: the admin knows
/// it from the project settings, and the user has no use for it.
fn env_url(project: &ProjectSource, key: &str) -> Result<String, EngineError> {
    resolve_env_url(key).ok_or_else(|| {
        tracing::warn!(project_id = project.id, "project connection URL is not set");
        EngineError::SourceNotConfigured
    })
}

/// PostgreSQL and SQLite connect through the URL alone. PostgreSQL needs a
/// database name apart from the schema, which the fields do not have (plan
/// 2.22). SQLite is a file, whose path the administrator of the server writes
/// in the environment and an administrator of the screen cannot choose (plan
/// 2.34).
fn url_alone(project: &ProjectSource) -> Result<String, EngineError> {
    match &project.connection {
        Connection::EnvUrl(key) => env_url(project, key),
        Connection::Fields { .. } => Err(EngineError::SourceKindUnsupported),
    }
}

/// What an engine that takes both forms of a connection makes of the
/// project's.
fn connect_options<T>(
    project: &ProjectSource,
    from_url: impl FnOnce(&str) -> Result<T, EngineError>,
    from_fields: impl FnOnce(&str, u16, &str, &str) -> Result<T, EngineError>,
) -> Result<T, EngineError> {
    match &project.connection {
        Connection::EnvUrl(key) => from_url(&env_url(project, key)?),
        Connection::Fields {
            host,
            port,
            user,
            password: Some(password),
        } => from_fields(host, *port, user, &password.0),
        Connection::Fields { password: None, .. } => {
            tracing::warn!(project_id = project.id, "project has no database password");
            Err(EngineError::SourceNotConfigured)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::explorer;
    use crate::limits::QueryLimiter;

    fn project(id: i64, env_url_key: &str, max_connections: u32) -> ProjectSource {
        ProjectSource {
            id,
            kind: SourceKind::MySql,
            connection: Connection::EnvUrl(env_url_key.to_owned()),
            db_name: "mijhar_test".to_owned(),
            max_connections,
            limits: Limits {
                max_rows: 10,
                max_bytes: 1 << 16,
            },
            query_timeout: Duration::from_secs(5),
        }
    }

    #[test]
    fn engines_not_built_yet_are_refused() {
        assert_eq!(SourceKind::from_name("mysql"), Ok(SourceKind::MySql));
        assert_eq!(SourceKind::from_name("postgres"), Ok(SourceKind::Postgres));
        assert_eq!(SourceKind::from_name("sqlite"), Ok(SourceKind::Sqlite));
        assert_eq!(
            SourceKind::from_name("clickhouse"),
            Ok(SourceKind::ClickHouse)
        );
        assert_eq!(SourceKind::from_name("trino"), Ok(SourceKind::Trino));
        assert_eq!(SourceKind::from_name("presto"), Ok(SourceKind::Presto));
        for kind in [
            "SQLite",
            "sqlite3",
            "MYSQL",
            "Postgres",
            "ClickHouse",
            "Trino",
            "starburst",
            "",
        ] {
            assert_eq!(
                SourceKind::from_name(kind),
                Err(EngineError::SourceKindUnsupported)
            );
        }
    }

    #[test]
    fn a_kind_tells_what_can_be_asked_of_its_servers() {
        for (kind, db_name, is_taken) in [
            (SourceKind::MySql, "sales", true),
            (SourceKind::Sqlite, "main", true),
            (SourceKind::Sqlite, "sales", false),
            (SourceKind::Trino, "hive.sales", true),
            (SourceKind::Trino, "sales", false),
            (SourceKind::Presto, "hive.مبيعات", false),
        ] {
            assert_eq!(kind.takes_db_name(db_name), is_taken, "{kind:?} {db_name}");
        }
        for (kind, user, is_taken) in [
            (SourceKind::MySql, "قارئ", true),
            (SourceKind::Trino, "reader@x.example", true),
            (SourceKind::Trino, "قارئ", false),
            (SourceKind::Presto, "a\nb", false),
        ] {
            assert_eq!(kind.takes_user(user), is_taken, "{kind:?} {user}");
        }
        for (kind, port, is_taken) in [
            (SourceKind::ClickHouse, 8123, true),
            (SourceKind::Trino, 8443, true),
            (SourceKind::Presto, 443, true),
            (SourceKind::Trino, 8080, false),
            (SourceKind::Presto, 8080, false),
        ] {
            assert_eq!(kind.takes_password(port), is_taken, "{kind:?} {port}");
        }
    }

    #[test]
    fn a_missing_variable_is_not_named_in_the_error() {
        let key = "MIJHAR_TEST_VARIABLE_THAT_IS_NEVER_SET";
        let error = Sources::new().pool(&project(1, key, 1)).unwrap_err();
        assert_eq!(error, EngineError::SourceNotConfigured);
        assert!(!error.to_string().contains(key));
        assert!(!error.code().contains(key));
    }

    fn with_fields(port: u16, password: Option<&str>) -> ProjectSource {
        ProjectSource {
            connection: Connection::Fields {
                host: "127.0.0.1".to_owned(),
                port,
                user: "reader".to_owned(),
                password: password.map(|p| Password::new(p.to_owned())),
            },
            ..project(1, "UNUSED", 1)
        }
    }

    #[test]
    fn a_password_is_missing_only_where_every_account_has_one() {
        for (kind, is_open) in [
            (SourceKind::MySql, false),
            (SourceKind::ClickHouse, false),
            (SourceKind::Trino, true),
            (SourceKind::Presto, true),
        ] {
            let source = ProjectSource {
                kind,
                db_name: "hive.sales".to_owned(),
                ..with_fields(1, None)
            };
            assert_eq!(Sources::new().pool(&source).is_ok(), is_open, "{kind:?}");
        }
    }

    #[tokio::test]
    async fn fields_open_a_pool_without_connecting() {
        // Port 1 refuses connections, so only a lazy pool can open here.
        let source = with_fields(1, Some("p@ss/w:rd"));
        assert!(Sources::new().pool(&source).is_ok());
    }

    #[tokio::test]
    async fn debug_never_shows_the_password() {
        for (kind, port) in [
            (SourceKind::MySql, 1),
            (SourceKind::ClickHouse, 1),
            // The usual port of TLS, without which a password goes nowhere.
            (SourceKind::Trino, 8443),
        ] {
            let source = ProjectSource {
                kind,
                db_name: "hive.sales".to_owned(),
                ..with_fields(port, Some("marker-password"))
            };
            let sources = Sources::new();
            let pool = sources.pool(&source).unwrap();
            for shown in [
                format!("{source:?}"),
                format!("{sources:?}"),
                format!("{pool:?}"),
            ] {
                assert!(!shown.contains("marker-password"), "{shown}");
                // How a header would spell it.
                assert!(!shown.contains("cmVhZGVyOm1hcmtlci1wYXNzd29yZA"), "{shown}");
            }
            assert!(format!("{source:?}").contains("Password(..)"));
        }
    }

    /// A server that takes connections and never says a word. The listener
    /// must outlive the reads.
    fn silent(query_timeout: Duration) -> (std::net::TcpListener, ProjectSource) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let source = ProjectSource {
            connection: Connection::Fields {
                host: "127.0.0.1".to_owned(),
                port: listener.local_addr().unwrap().port(),
                user: "reader".to_owned(),
                password: Some(Password::new("password".to_owned())),
            },
            query_timeout,
            ..project(1, "UNUSED", 1)
        };
        (listener, source)
    }

    #[tokio::test]
    async fn a_failed_read_is_not_tried_again_until_it_ages_or_the_project_changes() {
        let (_server, source) = silent(Duration::from_secs(30));
        let (sources, limiter) = (Sources::new(), QueryLimiter::new(1));
        let wait = Duration::from_millis(100);
        let read = || explorer::schema_unless_down(&sources, &limiter, &source, wait);
        let unavailable = Err(EngineError::SourceUnavailable);

        let started = Instant::now();
        assert_eq!(read().await, unavailable);
        assert!(started.elapsed() < Duration::from_secs(5));

        // Remembered: it answers while the only slot is taken.
        let slot = limiter.acquire().await.unwrap();
        let again = tokio::time::timeout(Duration::from_secs(1), read()).await;
        assert_eq!(again.unwrap(), Ok(None));
        drop(slot);

        let long_ago = Instant::now().checked_sub(FAILED_READ_TTL);
        sources.lock().get_mut(&source.id).unwrap().failed_at = long_ago;
        assert_eq!(read().await, unavailable);

        assert_eq!(read().await, Ok(None));
        sources.invalidate(source.id).await;
        assert_eq!(read().await, unavailable);
    }

    #[tokio::test]
    async fn only_catalogs_past_their_time_are_dropped() {
        let sources = Sources::new();
        for id in [1, 2] {
            let source = ProjectSource {
                id,
                ..with_fields(1, Some("password"))
            };
            assert!(sources.pool(&source).is_ok());
        }
        let keep = |id, read_at| {
            let catalog = Arc::new(Catalog { tables: Vec::new() });
            sources.lock().get_mut(&id).unwrap().catalog = Some((read_at, catalog));
        };
        keep(1, Instant::now());
        keep(2, Instant::now().checked_sub(CATALOG_TTL).unwrap());

        sources.drop_expired_catalogs();

        let entries = sources.lock();
        assert!(entries[&1].catalog.is_some());
        assert!(entries[&2].catalog.is_none());
    }

    #[tokio::test]
    async fn a_timeout_shorter_than_the_wait_still_holds() {
        let (_server, source) = silent(Duration::from_millis(100));
        let (sources, limiter) = (Sources::new(), QueryLimiter::new(1));
        let started = Instant::now();
        let wait = Duration::from_secs(20);
        let read = explorer::schema_unless_down(&sources, &limiter, &source, wait).await;
        assert_eq!(read, Err(EngineError::SourceUnavailable));
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[cfg(feature = "live-db")]
    mod live {
        use super::*;

        const URL_KEY: &str = "MIJHAR_TEST_URL";

        fn mysql(pool: Pool) -> MySqlPool {
            match pool {
                Pool::MySql(pool) => pool,
                _ => panic!("expected a MySQL pool"),
            }
        }

        #[tokio::test]
        async fn two_projects_do_not_share_a_pool() {
            let sources = Sources::new();
            let a = mysql(sources.pool(&project(1, URL_KEY, 1)).unwrap());
            let b = mysql(sources.pool(&project(2, URL_KEY, 1)).unwrap());
            let _held = a.acquire().await.unwrap();
            // A's only connection is taken; B still gets one of its own.
            let other = tokio::time::timeout(Duration::from_secs(5), b.acquire()).await;
            assert!(other.unwrap().is_ok());
            assert_eq!((a.size(), b.size()), (1, 1));
            // Asking again for A gives the same pool, not a new one.
            let again = mysql(sources.pool(&project(1, URL_KEY, 1)).unwrap());
            assert_eq!(again.size(), 1);
        }

        #[tokio::test]
        async fn invalidating_opens_a_new_pool_with_the_new_settings() {
            let sources = Sources::new();
            let old = mysql(sources.pool(&project(1, URL_KEY, 1)).unwrap());
            drop(old.acquire().await.unwrap());

            let changed = project(1, URL_KEY, 3);
            let cached = mysql(sources.pool(&changed).unwrap());
            assert_eq!(cached.options().get_max_connections(), 1);

            sources.invalidate(1).await;
            assert!(old.is_closed());
            let new = mysql(sources.pool(&changed).unwrap());
            assert_eq!(new.options().get_max_connections(), 3);
            assert!(!new.is_closed());
            drop(new.acquire().await.unwrap());
        }
    }
}
