-- no-transaction
-- The schema named the three kinds of database there were, and SQLite changes a
-- CHECK only when the table is built again. The new one takes any name, so the
-- next kind needs no migration: the engine alone says which of them it runs.
--
-- `projects` is a parent table: dropped with foreign keys on, it would take its
-- grants and logs along. And while it is gone, the triggers and the view that
-- name it would fail the renaming, which the old way of renaming does not check.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;
BEGIN IMMEDIATE;
CREATE TABLE projects_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL DEFAULT 'mysql' CHECK (kind <> ''),
    -- The environment variable that holds the URL. NULL: connected from the screen.
    env_url_key TEXT UNIQUE,
    -- Connected from the screen: the three together, or none.
    db_host TEXT,
    db_port INTEGER CHECK (db_port BETWEEN 1 AND 65535),
    db_user TEXT,
    -- A nonce of 12 bytes, then the encrypted text and its tag
    -- (ChaCha20-Poly1305 with the key of SECRET_KEY). NULL: not typed yet.
    db_password_enc BLOB,
    db_name TEXT NOT NULL,
    max_connections INTEGER NOT NULL DEFAULT 3,
    max_rows INTEGER NOT NULL DEFAULT 5000,
    max_bytes INTEGER NOT NULL DEFAULT 8388608,
    query_timeout_ms INTEGER NOT NULL DEFAULT 10000,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK ((env_url_key IS NULL) <> (db_host IS NULL)),
    CHECK ((db_host IS NULL) = (db_port IS NULL) AND (db_host IS NULL) = (db_user IS NULL)),
    CHECK (db_host IS NOT NULL OR db_password_enc IS NULL)
);
INSERT INTO projects_new (id, name, slug, kind, env_url_key, db_host, db_port, db_user,
                          db_password_enc, db_name, max_connections, max_rows, max_bytes,
                          query_timeout_ms, is_active, created_at)
    SELECT id, name, slug, kind, env_url_key, db_host, db_port, db_user,
           db_password_enc, db_name, max_connections, max_rows, max_bytes,
           query_timeout_ms, is_active, created_at FROM projects;
-- The last id given moves along, so that of a deleted project is not given again.
DELETE FROM sqlite_sequence WHERE name = 'projects_new';
INSERT INTO sqlite_sequence (name, seq)
    SELECT 'projects_new', seq FROM sqlite_sequence WHERE name = 'projects';
DROP TABLE projects;
ALTER TABLE projects_new RENAME TO projects;

-- The triggers of the old table went with it. These are the same, word for word.
CREATE TRIGGER assistant_project_changed AFTER UPDATE ON projects BEGIN
    UPDATE roles SET assistant_policy = NULL
      WHERE json_extract(assistant_policy, '$.project_id') = OLD.id;
END;
CREATE TRIGGER assistant_project_removed AFTER DELETE ON projects BEGIN
    UPDATE roles SET assistant_policy = NULL
      WHERE json_extract(assistant_policy, '$.project_id') = OLD.id;
END;
CREATE TRIGGER catalog_project_change AFTER UPDATE ON projects
WHEN NEW.kind <> OLD.kind OR NEW.db_name <> OLD.db_name
  OR NEW.env_url_key IS NOT OLD.env_url_key OR NEW.db_host IS NOT OLD.db_host
  OR NEW.db_port IS NOT OLD.db_port OR NEW.db_user IS NOT OLD.db_user
  OR NEW.db_password_enc IS NOT OLD.db_password_enc OR NEW.is_active <> OLD.is_active
BEGIN
    UPDATE catalog_models SET active = 0, revision = revision + 1
    WHERE project_id = OLD.id AND question_id IS NOT NULL;
END;
COMMIT;
PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
