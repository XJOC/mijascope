//! Upgrades a store whose schema names the kinds of databases there may be.
//! The table of projects is built again, and nothing else changes.

mod common;

use bi_store::db;
use common::TestResult;
use sqlx::migrate::Migrator;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, SqliteConnection};

static MIGRATOR: Migrator = sqlx::migrate!("./migrations");
const BEFORE: i64 = 30;

/// Project 3 is deleted, so 4 is the next id.
const ROWS: &str = r#"
INSERT INTO projects (id, name, slug, kind, env_url_key, db_name, max_rows, is_active, created_at) VALUES
    (1, 'المبيعات', 'sales', 'postgres', 'SALES_URL', 'public', 100, 0, '2025-01-02 03:04:05'),
    (3, 'Gone', 'gone', 'mysql', 'GONE_URL', 'gone', 100, 1, '2025-01-02 03:04:05');
INSERT INTO projects (id, name, slug, db_host, db_port, db_user, db_password_enc, db_name)
    VALUES (2, 'Shop', 'shop', '127.0.0.1', 3306, 'reader', X'00FF10', 'shop');
DELETE FROM projects WHERE id = 3;
INSERT INTO roles (id, name) VALUES (10, 'Readers');
INSERT INTO role_projects (role_id, project_id, builder_only) VALUES (10, 1, 1), (10, 2, 0);
UPDATE roles SET assistant_policy = '{"project_id": 2}' WHERE id = 10;
"#;

const PROJECTS: &str =
    "SELECT group_concat(concat_ws('|', id, name, slug, kind, quote(env_url_key),
    quote(db_host), quote(db_port), quote(db_user), quote(db_password_enc), db_name,
    max_connections, max_rows, max_bytes, query_timeout_ms, is_active, created_at), char(10))
    FROM projects";

/// Every table, index, view and trigger but the table of projects itself.
const REST: &str = "SELECT group_concat(concat_ws('|', type, name, tbl_name, sql), char(10))
    FROM (SELECT * FROM sqlite_master WHERE (type, name) <> ('table', 'projects')
          ORDER BY type, name)";

async fn text(conn: &mut SqliteConnection, sql: &'static str) -> TestResult<String> {
    Ok(sqlx::query_scalar(sql).fetch_one(conn).await?)
}

async fn run(conn: &mut SqliteConnection, sql: &'static str) -> Result<i64, sqlx::Error> {
    let done = sqlx::raw_sql(sql).execute(conn).await?;
    Ok(done.last_insert_rowid())
}

#[tokio::test]
async fn projects_take_a_new_kind_and_keep_all_they_had() -> TestResult<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("app.db");
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true);
    let mut old = options.foreign_keys(true).connect().await?;
    MIGRATOR.run_to(BEFORE, &mut old).await?;
    run(&mut old, ROWS).await?;
    let before = (text(&mut old, PROJECTS).await?, text(&mut old, REST).await?);
    assert_eq!(before.0.lines().count(), 2);
    let refused = run(&mut old, "UPDATE projects SET kind = 'clickhouse'").await;
    assert!(refused.is_err());
    old.close().await?;

    let pool = db::open(&path).await?;
    let mut conn = pool.acquire().await?;
    let after = (
        text(&mut conn, PROJECTS).await?,
        text(&mut conn, REST).await?,
    );
    assert_eq!(after, before);
    let settings: (bool, bool, i64) = sqlx::query_as(
        "SELECT (SELECT foreign_keys FROM pragma_foreign_keys),
                (SELECT legacy_alter_table FROM pragma_legacy_alter_table),
                (SELECT count(*) FROM pragma_foreign_key_check)",
    )
    .fetch_one(&mut *conn)
    .await?;
    assert_eq!(settings, (true, false, 0));

    let add = "INSERT INTO projects (name, slug, kind, env_url_key, db_name)
               VALUES ('Events', 'events', 'clickhouse', 'EVENTS_URL', 'events')";
    assert_eq!(run(&mut conn, add).await?, 4);
    assert!(
        run(&mut conn, "UPDATE projects SET kind = ''")
            .await
            .is_err()
    );

    // The triggers of the table still run, and so does what a deletion takes along.
    run(
        &mut conn,
        "UPDATE projects SET name = 'Shop 2' WHERE id = 2",
    )
    .await?;
    let policies = "SELECT count(*) || '' FROM roles WHERE assistant_policy IS NOT NULL";
    assert_eq!(text(&mut conn, policies).await?, "0");
    run(&mut conn, "DELETE FROM projects WHERE id = 1").await?;
    let grants = "SELECT group_concat(project_id) FROM role_projects";
    assert_eq!(text(&mut conn, grants).await?, "2");
    Ok(())
}
