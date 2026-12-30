#!/usr/bin/env bash
# Runs the live tests of the engine and the server (crates/bi-engine and
# crates/bi-server, feature `live-db`) against MySQL 8 and MariaDB 11 in
# Docker, the PostgreSQL ones against PostgreSQL 17, and the ClickHouse ones
# against three versions of it. Then the question builder is asked on all of
# them and on a SQLite file, and the containers are removed.
#
# With `trino` it does the same on two versions of Trino and on Presto, and
# starts of the others only the MySQL that the builder is compared with. These
# servers take some ten gigabytes of memory, so they have a run of their own.
#
# Engine queries use the SELECT-only reader. Schema race tests use a
# separate account limited to projection_race for their setup and DDL.
#
# Usage: scripts/test-db.sh [trino] [extra cargo test args]
set -euo pipefail

cd "$(dirname "$0")/.."

export COMPOSE_PROFILES=own
if [ "${1:-}" = trino ]; then
  COMPOSE_PROFILES=trino
  shift
fi

# The compose plugin when Docker has it, else the standalone binary.
if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose -f scripts/test-db.compose.yml)
else
  COMPOSE=(docker-compose -f scripts/test-db.compose.yml)
fi
MYSQL_PORT="${MYSQL_PORT:-33061}"
MARIADB_PORT="${MARIADB_PORT:-33062}"
POSTGRES_PORT="${POSTGRES_PORT:-33063}"
CLICKHOUSE_PORT="${CLICKHOUSE_PORT:-33064}"
CLICKHOUSE_25_PORT="${CLICKHOUSE_25_PORT:-33065}"
CLICKHOUSE_24_PORT="${CLICKHOUSE_24_PORT:-33066}"
TRINO_PORT="${TRINO_PORT:-33067}"
TRINO_476_PORT="${TRINO_476_PORT:-33068}"
PRESTO_PORT="${PRESTO_PORT:-33069}"
export MYSQL_PORT MARIADB_PORT POSTGRES_PORT
export CLICKHOUSE_PORT CLICKHOUSE_25_PORT CLICKHOUSE_24_PORT
export TRINO_PORT TRINO_476_PORT PRESTO_PORT

if ! docker info >/dev/null 2>&1; then
  echo "test-db: Docker is not running" >&2
  exit 2
fi

SQLITE_DIR="$(mktemp -d)"
trap '"${COMPOSE[@]}" down -v >/dev/null 2>&1 || true; rm -rf -- "$SQLITE_DIR"' EXIT
"${COMPOSE[@]}" up -d --wait

# One row with a value in every type the engine converts, one row of NULLs,
# 1000 numbers to build long or slow queries from, related tables for the
# explorer, and a second database it must not show.
seed() {
  cat <<'SQL'
CREATE TABLE types (
  id INT PRIMARY KEY,
  c_int INT NULL,
  c_ubig BIGINT UNSIGNED NULL,
  c_dec DECIMAL(20, 4) NULL,
  c_double DOUBLE NULL,
  c_bool TINYINT(1) NULL,
  c_varchar VARCHAR(100) NULL,
  c_text TEXT NULL,
  c_date DATE NULL,
  c_datetime DATETIME NULL,
  c_ts TIMESTAMP NULL DEFAULT NULL,
  c_json JSON NULL,
  c_bit BIT(8) NULL
);
INSERT INTO types VALUES
  (1, -2147483648, 18446744073709551615, -1234567890123456.7891, 3.5, 1,
   'abc', 'مرحبا بالعالم', '2024-02-29', '2024-05-06 07:08:09',
   '2024-05-06 07:08:09', '{"a": [1, "ب"]}', b'10100101'),
  (2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);

CREATE TABLE numbers (n INT PRIMARY KEY);
INSERT INTO numbers (n)
  SELECT a.d * 100 + b.d * 10 + c.d + 1
  FROM (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
        UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
        UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) a,
       (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
        UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
        UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) b,
       (SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
        UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6
        UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) c;

-- Related tables for the explorer. Notes hold `%` and `_`, which a search
-- must match literally.
CREATE TABLE customers (id INT PRIMARY KEY, name VARCHAR(100) NOT NULL);
INSERT INTO customers (id, name)
  SELECT n, CONCAT('عميل ', n) FROM numbers WHERE n <= 10;
CREATE TABLE orders (
  id INT PRIMARY KEY,
  customer_id INT NOT NULL,
  note VARCHAR(100) NULL,
  CONSTRAINT orders_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);
INSERT INTO orders (id, customer_id, note)
  SELECT n, n % 10 + 1,
         CASE WHEN n % 25 = 0 THEN '50% off'
              WHEN n % 20 = 0 THEN 'a_b'
              ELSE CONCAT('order ', n) END
  FROM numbers WHERE n <= 100;
CREATE VIEW customer_orders AS
  SELECT customer_id, COUNT(*) AS orders FROM orders GROUP BY customer_id;
CREATE TABLE `odd``name` (`odd``col` INT PRIMARY KEY);
INSERT INTO `odd``name` VALUES (1), (2);

-- Cells the page spells in its own way, each beside the ones it could be taken
-- for: a press on one opens its rows and no others.
CREATE TABLE marks (
  id INT PRIMARY KEY,
  yes TINYINT(1) NULL,
  word VARCHAR(20) COLLATE utf8mb4_spanish_ci NULL,
  f FLOAT NULL,
  d DOUBLE NULL,
  price DECIMAL(10, 2) NULL,
  big BIGINT UNSIGNED NULL,
  bits BIT(3) NULL,
  made YEAR NULL,
  lasted TIME NULL,
  moment DATETIME(3) NULL,
  seen TIMESTAMP(3) NULL DEFAULT NULL,
  bytes VARBINARY(20) NULL,
  doc JSON NULL
);
INSERT INTO marks VALUES
  (1, 1, 'true', 0.1, 131072.015625, 47.10, 18446744073709551615, b'1', 2024, '07:08:09',
   '2024-05-06 07:08:09.500', '2024-05-06 07:08:09.500', 'true', 'true'),
  (2, 0, 'false', 123456792, 131072.02, 0.00, 18446744073709551614, b'0', 1999, '-01:00:00',
   '2024-05-06 07:08:09', '2024-05-06 07:08:09', 'false', 'false'),
  (3, 2, '1', 131072.02, 1e21, 47.11, 9007199254740993, b'101', 2024, '100:00:00',
   '2024-05-06 00:00:00', '2024-05-06 00:00:00', '1', '"paid"'),
  (4, 0, '0', 1.5, 0, -0.50, 123456792, b'0', NULL, '00:00:00', NULL, NULL, '0',
   '{"b": 1, "a": [1, "ب"]}'),
  (5, NULL, '0.1', NULL, 80, NULL, 123456790, NULL, NULL, NULL, NULL, NULL, NULL, '[1, 2]');

CREATE USER 'reader'@'%' IDENTIFIED BY 'reader';
GRANT SELECT ON mijhar_test.* TO 'reader'@'%';

-- The reader may see this database too; the explorer must still not show it.
CREATE DATABASE other_db;
CREATE TABLE other_db.secret (id INT PRIMARY KEY);
GRANT SELECT ON other_db.* TO 'reader'@'%';
SQL
  cat scripts/test-projection.sql
}

# The client in the image would read the Arabic text as latin1 otherwise.
CLIENT_ARGS=(-uroot -proot --default-character-set=utf8mb4 mijhar_test)
seed | "${COMPOSE[@]}" exec -T mysql mysql "${CLIENT_ARGS[@]}"

# The same ideas as the MySQL seed, in PostgreSQL terms: the project's schema
# is `shop`, the reader may also see `other_schema` (the explorer must not
# show it), a table the reader may not select, and a writer role to prove the
# session itself is read-only.
seed_postgres() {
  cat <<'SQL'
CREATE SCHEMA shop;
CREATE SCHEMA other_schema;
CREATE TYPE shop.mood AS ENUM ('sad', 'happy');
CREATE TABLE shop.types (
  id int PRIMARY KEY,
  c_int2 smallint, c_int4 int, c_int8 bigint, c_num numeric(20, 4),
  c_f4 real, c_f8 double precision, c_bool boolean,
  c_varchar varchar(100), c_text text, c_char char(3),
  c_date date, c_ts timestamp, c_tstz timestamptz, c_time time,
  c_interval interval, c_uuid uuid, c_json json, c_jsonb jsonb,
  c_bytea bytea, c_ints int[], c_texts text[], c_enum shop.mood,
  c_inet inet, c_cidr cidr
);
INSERT INTO shop.types VALUES
  (1, -32768, -2147483648, 9223372036854775807, -1234567890123456.7891,
   0.1, 3.5, true, 'abc', 'مرحبا بالعالم', 'ab',
   '2024-02-29', '2024-05-06 07:08:09.5', '2024-05-06 07:08:09+03', '07:08:09',
   '1 year 2 mons 3 days 04:05:06.5', 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
   '{"a": [1, "ب"]}', '{"a": [1, "ب"]}', '\x00ff10',
   '{1,NULL,3}', '{plain,"a b",NULL,""}', 'happy', '10.0.0.1', '10.0.0.0/8'),
  (2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);

CREATE TABLE shop.numbers (n int PRIMARY KEY);
INSERT INTO shop.numbers SELECT generate_series(1, 1000);

CREATE TABLE shop.customers (id int PRIMARY KEY, name varchar(100) NOT NULL);
INSERT INTO shop.customers SELECT n, 'عميل ' || n FROM shop.numbers WHERE n <= 10;
CREATE TABLE shop.orders (
  id int PRIMARY KEY,
  customer_id int NOT NULL,
  note varchar(100) NULL,
  CONSTRAINT orders_customer FOREIGN KEY (customer_id) REFERENCES shop.customers (id)
);
INSERT INTO shop.orders
  SELECT n, n % 10 + 1,
         CASE WHEN n % 25 = 0 THEN '50% off'
              WHEN n % 20 = 0 THEN 'a_b'
              ELSE 'order ' || n END
  FROM shop.numbers WHERE n <= 100;
CREATE VIEW shop.customer_orders AS
  SELECT customer_id, COUNT(*) AS orders FROM shop.orders GROUP BY customer_id;
CREATE TABLE shop."odd""name" ("odd""col" int PRIMARY KEY);
INSERT INTO shop."odd""name" VALUES (1), (2);
CREATE TABLE shop.hidden (id int PRIMARY KEY);
CREATE TABLE other_schema.secret (id int PRIMARY KEY);
ANALYZE;

CREATE ROLE reader LOGIN PASSWORD 'reader';
GRANT USAGE ON SCHEMA shop, other_schema TO reader;
GRANT SELECT ON ALL TABLES IN SCHEMA shop, other_schema TO reader;
REVOKE SELECT ON shop.hidden FROM reader;
CREATE ROLE writer LOGIN PASSWORD 'writer';
GRANT USAGE ON SCHEMA shop TO writer;
GRANT SELECT, INSERT ON shop.numbers TO writer;
SQL
}

if [ "$COMPOSE_PROFILES" = trino ]; then
  for service in trino trino_476; do
    "${COMPOSE[@]}" exec -T "$service" trino --user root --file /test-db.sql
  done
  "${COMPOSE[@]}" exec -T presto presto-cli --user root --file /test-db.sql
else
  seed | "${COMPOSE[@]}" exec -T mariadb mariadb "${CLIENT_ARGS[@]}"
  seed_postgres | "${COMPOSE[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -q -U postgres -d mijhar_test
  for service in clickhouse clickhouse_25 clickhouse_24; do
    "${COMPOSE[@]}" exec -T "$service" clickhouse-client --user root --password root --multiquery \
      <scripts/test-db.clickhouse.sql
  done
fi

# One whose tests fail does not keep the others from being asked.
failed=()
ask() {
  echo "test-db: $1"
  "${@:2}" || failed+=("$1")
}

ask_mysql() {
  MIJHAR_TEST_URL="mysql://reader:reader@127.0.0.1:$1/mijhar_test" \
  MIJHAR_TEST_DDL_URL="mysql://projection_ddl:projection_ddl@127.0.0.1:$1/projection_race" \
    cargo test --no-fail-fast -p bi-engine -p bi-server \
    --features bi-engine/live-db,bi-server/live-db "${@:2}"
}

# The PostgreSQL tests are their own feature: MIJHAR_TEST_URL names another
# kind of server here, so the MySQL live tests must not run against it.
ask_postgres() {
  MIJHAR_TEST_URL="postgres://reader:reader@127.0.0.1:$POSTGRES_PORT/mijhar_test" \
    cargo test --no-fail-fast -p bi-engine --features bi-engine/live-postgres "$@"
}

ask_clickhouse() {
  MIJHAR_TEST_URL="http://reader:reader@127.0.0.1:$1" \
    cargo test --no-fail-fast -p bi-engine --features bi-engine/live-clickhouse \
    --test live_clickhouse --test live_clickhouse_explorer --test live_clickhouse_words --test pressing "${@:2}"
}

ask_trino() {
  MIJHAR_TEST_KIND="$1" MIJHAR_TEST_URL="http://reader@127.0.0.1:$2" \
    cargo test --no-fail-fast -p bi-engine --features bi-engine/live-trino \
    --test live_trino --test live_trino_explorer --test live_trino_words --test pressing "${@:3}"
}

# The builder's questions are asked on every server that has its URL here, and
# compared between them, so they come once all of these are there. They come
# last, because they set the clock of MySQL and MariaDB to UTC.
ask_builder() {
  cargo test -p bi-server --features bi-server/live-builder --test builder_live "$@"
}
export MIJHAR_TEST_MYSQL_URL="mysql://reader:reader@127.0.0.1:$MYSQL_PORT/mijhar_test"

if [ "$COMPOSE_PROFILES" = trino ]; then
  export MIJHAR_TEST_TRINO_URL="http://reader@127.0.0.1:$TRINO_PORT"
  export MIJHAR_TEST_TRINO_476_URL="http://reader@127.0.0.1:$TRINO_476_PORT"
  export MIJHAR_TEST_PRESTO_URL="http://reader@127.0.0.1:$PRESTO_PORT"
  ask "Trino 484" ask_trino trino "$TRINO_PORT" "$@"
  ask "Trino 476" ask_trino trino "$TRINO_476_PORT" "$@"
  ask "Presto 0.300" ask_trino presto "$PRESTO_PORT" "$@"
else
  export MIJHAR_TEST_MARIADB_URL="mysql://reader:reader@127.0.0.1:$MARIADB_PORT/mijhar_test"
  export MIJHAR_TEST_POSTGRES_URL="postgres://reader:reader@127.0.0.1:$POSTGRES_PORT/mijhar_test"
  export MIJHAR_TEST_SQLITE_URL="sqlite://$SQLITE_DIR/builder.db"
  export MIJHAR_TEST_CLICKHOUSE_URL="http://reader:reader@127.0.0.1:$CLICKHOUSE_PORT"
  export MIJHAR_TEST_CLICKHOUSE_25_URL="http://reader:reader@127.0.0.1:$CLICKHOUSE_25_PORT"
  export MIJHAR_TEST_CLICKHOUSE_24_URL="http://reader:reader@127.0.0.1:$CLICKHOUSE_24_PORT"
  ask "MySQL 8" ask_mysql "$MYSQL_PORT" "$@"
  ask "MariaDB 11" ask_mysql "$MARIADB_PORT" "$@"
  ask "PostgreSQL 17" ask_postgres "$@"
  ask "ClickHouse 26.12" ask_clickhouse "$CLICKHOUSE_PORT" "$@"
  ask "ClickHouse 25.8" ask_clickhouse "$CLICKHOUSE_25_PORT" "$@"
  ask "ClickHouse 24.8" ask_clickhouse "$CLICKHOUSE_24_PORT" "$@"
fi
ask "the question builder on every kind" ask_builder "$@"

if [ "${#failed[@]}" -gt 0 ]; then
  printf 'test-db: FAILED on %s\n' "${failed[@]}" >&2
  exit 1
fi
