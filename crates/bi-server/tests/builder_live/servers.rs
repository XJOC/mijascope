//! The real servers, and what each of them needs before it is asked.
//! `just test-db` starts them and names them in the environment.

use std::time::Duration;

use bi_engine::executor::{Format, Query, Status, execute};
use bi_engine::explorer::{Column, schema};
use bi_engine::limits::{Limits, QueryLimiter};
use bi_engine::source::{Connection as Link, ProjectSource, SourceKind, Sources};
use bi_engine::template::Variable;
use bi_store::builder::Dialect;
use openidconnect::reqwest;
use serde::Deserialize;
use serde_json::Value;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{AssertSqlSafe, Connection, Database, Executor, MySql, Postgres, Sqlite};

use crate::Outcome;
use crate::shop::Shop;

/// The database of these tests, or the schema on PostgreSQL.
const PLACE: &str = "builder_live";

/// How a server writes what the shared rows need.
pub struct Spelling {
    pub quote: &'static str,
    pub stamp: &'static str,
    pub zoned: &'static str,
}

pub struct Server {
    pub name: &'static str,
    /// As `projects.kind` has it.
    pub kind: &'static str,
    /// The environment variable with its URL.
    url: &'static str,
    /// The cases that this version turns away and a newer one answers.
    pub too_new: &'static [&'static str],
}

const fn server(name: &'static str, kind: &'static str, url: &'static str) -> Server {
    Server {
        name,
        kind,
        url,
        too_new: &[],
    }
}

/// The others are compared with the first. Three versions of ClickHouse,
/// since its servers do not agree with each other on every question.
pub const SERVERS: [Server; 7] = [
    server("MySQL 8", "mysql", "MIJHAR_TEST_MYSQL_URL"),
    server("MariaDB 11", "mysql", "MIJHAR_TEST_MARIADB_URL"),
    server("PostgreSQL 17", "postgres", "MIJHAR_TEST_POSTGRES_URL"),
    server("SQLite", "sqlite", "MIJHAR_TEST_SQLITE_URL"),
    server(
        "ClickHouse 26.12",
        "clickhouse",
        "MIJHAR_TEST_CLICKHOUSE_URL",
    ),
    Server {
        too_new: &["a join by comparison"],
        ..server(
            "ClickHouse 25.8",
            "clickhouse",
            "MIJHAR_TEST_CLICKHOUSE_25_URL",
        )
    },
    Server {
        too_new: &["a join by comparison"],
        ..server(
            "ClickHouse 24.8",
            "clickhouse",
            "MIJHAR_TEST_CLICKHOUSE_24_URL",
        )
    },
];

/// Everything of `script`, one statement after another.
async fn run<DB: Database>(mut conn: DB::Connection, script: String) -> Outcome<()>
where
    for<'c> &'c mut DB::Connection: Executor<'c, Database = DB>,
{
    sqlx::raw_sql(AssertSqlSafe(script))
        .execute(&mut conn)
        .await?;
    conn.close().await?;
    Ok(())
}

async fn fill_file(file: &str, shop: &Shop) -> Outcome<()> {
    if std::fs::exists(file)? {
        std::fs::remove_file(file)?;
    }
    let options = SqliteConnectOptions::new()
        .filename(file)
        .create_if_missing(true);
    let tables = shop.script(Spelling {
        quote: "`",
        stamp: "DATETIME",
        zoned: "TIMESTAMP",
    });
    let zoned = "CREATE TABLE zoned (id INTEGER PRIMARY KEY, at TIMESTAMP);
         INSERT INTO zoned VALUES (1, '2024-03-01 00:30:00+03:00'),
           (2, '2024-12-31T23:30:00-05:00'), (3, '2024-03-01 12:00:00Z');";
    let conn = sqlx::SqliteConnection::connect_with(&options).await?;
    run::<Sqlite>(conn, format!("{tables} {zoned}")).await
}

/// A time that has a zone in the type of its column, the types of text that no
/// other kind has, and the types that hold a day before 1970.
const CLICKHOUSE_ALONE: &str = "
    CREATE TABLE zoned (id INTEGER PRIMARY KEY, at DateTime('Asia/Riyadh'));
    INSERT INTO zoned VALUES (1, '2024-03-01 00:30:00'), (2, '2024-12-31 23:30:00'),
      (3, '2024-03-01 12:00:00');
    CREATE TABLE texts (id INTEGER PRIMARY KEY, choice Enum8('' = 0, 'late' = 1, 'Later' = 2),
      code FixedString(5), known LowCardinality(String));
    INSERT INTO texts VALUES (1, 'late', 'late', 'late'), (2, 'Later', 'Later', 'Later'),
      (3, '', '', '');
    CREATE TABLE old (id INTEGER PRIMARY KEY, day Date32, moment DateTime64(3, 'Asia/Riyadh'));
    INSERT INTO old VALUES (1, '1901-02-03', '1901-02-03 00:00:00'),
      (2, '1965-05-01', '1965-05-01 00:00:00'), (3, '2024-05-01', '2024-05-01 00:00:00')";

async fn fill_clickhouse(url: &str, shop: &Shop) -> Outcome<()> {
    let tables = shop.script(Spelling {
        quote: "`",
        stamp: "DateTime",
        zoned: "DateTime('UTC')",
    });
    let place = format!(
        "DROP DATABASE IF EXISTS {PLACE}; CREATE DATABASE {PLACE};
         GRANT SELECT ON {PLACE}.* TO reader"
    );
    run_over_http(url, "default", &place).await?;
    run_over_http(url, PLACE, &format!("{tables} {CLICKHOUSE_ALONE}")).await
}

/// ClickHouse takes one statement in a request. The shared tables name no
/// engine, and those with no key are kept in no order.
async fn run_over_http(url: &str, db_name: &str, script: &str) -> Outcome<()> {
    let http = reqwest::Client::new();
    for statement in script.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        let in_order = !statement.starts_with("CREATE TABLE") || statement.contains("PRIMARY KEY");
        let engine = if in_order {
            ""
        } else {
            " ENGINE = MergeTree ORDER BY tuple()"
        };
        let request = http
            .post(url)
            .body(format!("{statement}{engine}"))
            .query(&[("database", db_name), ("default_table_engine", "MergeTree")]);
        let answer = request.send().await?;
        if !answer.status().is_success() {
            return Err(format!("{}\n{statement:.200}", answer.text().await?).into());
        }
    }
    Ok(())
}

impl Server {
    /// Makes the shared tables. The questions are asked of a reader, as a
    /// project's are, so somebody else writes them.
    pub async fn fill(&self, shop: &Shop) -> Outcome<()> {
        let url = std::env::var(self.url)?;
        match SourceKind::from_name(self.kind)? {
            // The day has to be the same everywhere, and MySQL alone takes it
            // from the server's own zone.
            SourceKind::MySql => {
                let conn = connect::<MySql>(&url.replace("reader:reader@", "root:root@")).await?;
                let tables = shop.script(Spelling {
                    quote: "`",
                    stamp: "DATETIME",
                    zoned: "TIMESTAMP",
                });
                let script = format!(
                    "SET GLOBAL time_zone = '+00:00'; SET time_zone = '+00:00';
                     DROP DATABASE IF EXISTS {PLACE}; CREATE DATABASE {PLACE} CHARACTER SET utf8mb4;
                     USE {PLACE}; {tables} GRANT SELECT ON {PLACE}.* TO 'reader'@'%';"
                );
                run::<MySql>(conn, script).await
            }
            SourceKind::Postgres => {
                let conn =
                    connect::<Postgres>(&url.replace("reader:reader@", "postgres:root@")).await?;
                let tables = shop.script(Spelling {
                    quote: "\"",
                    stamp: "TIMESTAMP",
                    zoned: "TIMESTAMP WITH TIME ZONE",
                });
                let script = format!(
                    "SET client_min_messages = warning; SET TIME ZONE 'UTC';
                     DROP SCHEMA IF EXISTS {PLACE} CASCADE; CREATE SCHEMA {PLACE}; SET search_path = {PLACE};
                     {tables} GRANT USAGE ON SCHEMA {PLACE} TO reader;
                     GRANT SELECT ON ALL TABLES IN SCHEMA {PLACE} TO reader;"
                );
                run::<Postgres>(conn, script).await
            }
            SourceKind::Sqlite => fill_file(url.trim_start_matches("sqlite://"), shop).await,
            SourceKind::ClickHouse => {
                fill_clickhouse(&url.replace("reader:reader@", "root:root@"), shop).await
            }
        }
    }

    pub fn dialect(&self) -> Outcome<&'static Dialect> {
        Dialect::of(self.kind).ok_or_else(|| format!("{} has no row in DIALECTS", self.kind).into())
    }

    fn project(&self) -> Outcome<ProjectSource> {
        let kind = SourceKind::from_name(self.kind)?;
        Ok(ProjectSource {
            id: 1,
            kind,
            connection: Link::EnvUrl(self.url.to_owned()),
            db_name: match kind {
                SourceKind::Sqlite => "main".to_owned(),
                _ => PLACE.to_owned(),
            },
            max_connections: 2,
            limits: Limits {
                max_rows: 10_000,
                max_bytes: 4 << 20,
            },
            query_timeout: Duration::from_secs(20),
        })
    }
}

async fn connect<DB: Database>(url: &str) -> Outcome<DB::Connection> {
    Ok(DB::Connection::connect(url).await?)
}

/// What a card is sent.
#[derive(Debug, Deserialize)]
pub struct Answer {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
}

/// A server as a project of Mijhar reaches it: with its guard and its limits.
pub struct Asked<'a> {
    pub server: &'a Server,
    sources: Sources,
    limiter: QueryLimiter,
    project: ProjectSource,
}

impl<'a> Asked<'a> {
    pub fn new(server: &'a Server) -> Outcome<Self> {
        Ok(Self {
            server,
            sources: Sources::new(),
            limiter: QueryLimiter::new(4),
            project: server.project()?,
        })
    }

    pub async fn rows(&self, sql: &str, vars: &[Variable<'_>]) -> Outcome<Vec<Value>> {
        Ok(self.answer(sql, vars).await?.rows)
    }

    pub async fn answer(&self, sql: &str, vars: &[Variable<'_>]) -> Outcome<Answer> {
        let query = Query {
            sql,
            vars,
            format: Format::Json,
        };
        let execution = execute(&self.sources, &self.limiter, &self.project, &query).await;
        if execution.status != Status::Ok {
            let name = self.server.name;
            return Err(format!(
                "{name}: {:?} {:?}\n{sql}",
                execution.status, execution.error
            )
            .into());
        }
        let bytes = execution
            .output
            .map(|o| o.chunks.concat())
            .unwrap_or_default();
        Ok(serde_json::from_slice(&bytes)?)
    }

    /// The columns of a table as the builder's screens are told of them.
    pub async fn columns(&self, table: &str) -> Outcome<Vec<Column>> {
        let catalog = schema(&self.sources, &self.limiter, &self.project).await?;
        let found = catalog.tables.iter().find(|t| t.name == table);
        Ok(found.map(|t| t.columns.clone()).unwrap_or_default())
    }
}
