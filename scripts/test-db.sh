#!/usr/bin/env bash
# Runs the live tests of the engine and the server (crates/bi-engine and
# crates/bi-server, feature `live-db`) against MySQL 8 and MariaDB 11 in
# Docker, the PostgreSQL ones against PostgreSQL 17, and the ClickHouse ones
# against three versions of it. Then the question builder is asked on all of
# them and on a SQLite file, and the containers are removed.
#
# Engine queries use the SELECT-only reader. Schema race tests use a
# separate account limited to projection_race for their setup and DDL.
#
# Usage: scripts/test-db.sh [extra cargo test args]
set -euo pipefail

cd "$(dirname "$0")/.."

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
export MYSQL_PORT MARIADB_PORT POSTGRES_PORT
export CLICKHOUSE_PORT CLICKHOUSE_25_PORT CLICKHOUSE_24_PORT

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
seed | "${COMPOSE[@]}" exec -T mariadb mariadb "${CLIENT_ARGS[@]}"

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
seed_postgres | "${COMPOSE[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -q -U postgres -d mijhar_test

# The same ideas once more. The tables are sorted by `id`, as a page of the
# explorer is; one is sorted by names that need quotes, one is let to the
# reader in part, and one not at all. Each account after the first is at
# another level of `readonly`, or has a limit it may not raise.
seed_clickhouse() {
  cat <<'SQL'
CREATE DATABASE shop;
CREATE DATABASE other_db;
CREATE TABLE shop.types (
  id Int32,
  c_int8 Nullable(Int8), c_int32 Nullable(Int32), c_int64 Nullable(Int64),
  c_uint64 Nullable(UInt64), c_int256 Nullable(Int256), c_dec Nullable(Decimal(20, 4)),
  c_f32 Nullable(Float32), c_f64 Nullable(Float64), c_bool Nullable(Bool),
  c_string Nullable(String), c_fixed Nullable(FixedString(4)),
  c_low LowCardinality(Nullable(String)), c_enum Nullable(Enum8('sad' = 1, 'happy' = 2)),
  c_uuid Nullable(UUID), c_ipv4 Nullable(IPv4), c_ipv6 Nullable(IPv6),
  c_date Nullable(Date), c_date32 Nullable(Date32), c_time Nullable(DateTime),
  c_zoned Nullable(DateTime('Asia/Riyadh')), c_time64 Nullable(DateTime64(3)),
  c_array Array(Nullable(Int32)), c_map Map(String, UInt8), c_tuple Tuple(UInt8, String)
) ENGINE = MergeTree ORDER BY id;
INSERT INTO shop.types VALUES
  (1, -128, -2147483648, 9223372036854775807, 18446744073709551615,
   -57896044618658097711785492504343953926634992332820282019728792003956564819968,
   -1234567890123456.7891, 0.1, 3.5, true, 'مرحبا بالعالم', 'ab', 'paid', 'happy',
   'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', '10.0.0.1', '2001:db8::1',
   '2024-02-29', '1925-01-01', '2024-05-06 07:08:09', '2024-05-06 07:08:09',
   '2024-05-06 07:08:09.500', [1, NULL, 3], {'k': 1}, (1, 'a')),
  (2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, [], {}, (0, ''));

CREATE TABLE shop.numbers (n Int32) ENGINE = MergeTree ORDER BY n;
INSERT INTO shop.numbers SELECT number + 1 FROM numbers(1000);
CREATE TABLE shop.customers (id Int32, name String) ENGINE = MergeTree ORDER BY id;
INSERT INTO shop.customers SELECT n, concat('عميل ', toString(n)) FROM shop.numbers WHERE n <= 10;
CREATE TABLE shop.orders (id Int32, customer_id Int32, note Nullable(String))
  ENGINE = MergeTree ORDER BY id;
INSERT INTO shop.orders
  SELECT n, n % 10 + 1,
         multiIf(n % 25 = 0, '50% off', n % 20 = 0, 'a_b', concat('order ', toString(n)))
  FROM shop.numbers WHERE n <= 100;
CREATE VIEW shop.customer_orders AS
  SELECT customer_id, count() AS orders FROM shop.orders GROUP BY customer_id;
CREATE MATERIALIZED VIEW shop.kept_orders ENGINE = MergeTree ORDER BY id
  AS SELECT id FROM shop.orders;
CREATE TABLE shop.`odd"name` (`odd"col` Int32) ENGINE = MergeTree ORDER BY `odd"col`;
INSERT INTO shop.`odd"name` VALUES (1), (2);
CREATE TABLE shop.`مبيعات` (amount Int32, `المدينة` String, `day of sale` Date)
  ENGINE = MergeTree ORDER BY (`المدينة`, `day of sale`, toYear(`day of sale`));
INSERT INTO shop.`مبيعات` VALUES (3, 'ب', '2024-01-01'), (2, 'أ', '2024-02-01'), (1, 'أ', '2024-01-01');
CREATE TABLE shop.staff (id Int32, name String, salary Int32) ENGINE = MergeTree ORDER BY id;
INSERT INTO shop.staff VALUES (1, 'سارة', 9000);
CREATE TABLE shop.hidden (id Int32) ENGINE = MergeTree ORDER BY id;
CREATE VIEW shop.asked_with AS SELECT toString(getSetting('readonly')) AS level,
  toString(getSetting('cancel_http_readonly_queries_on_client_close')) AS cancels;
CREATE TABLE other_db.secret (id Int32) ENGINE = MergeTree ORDER BY id;

-- Cells the page spells in its own way, each beside the ones it could be taken
-- for: a press on one opens its rows and no others.
CREATE TABLE shop.marks (
  id Int32, yes Bool, word String, f Float32, d Float64, price Decimal(10, 2), money Decimal(18, 4),
  big UInt64, code FixedString(3), mood Enum8('true' = 1, '1' = 2, '' = 3), kind LowCardinality(String),
  day Date, moment DateTime, seen DateTime64(3), zoned DateTime('Asia/Riyadh'),
  list Array(String), dict Map(String, UInt8), pair Tuple(a UInt8, b String)
) ENGINE = MergeTree ORDER BY id;
INSERT INTO shop.marks VALUES
  (1, true, 'true', 0.1, 131072.015625, 47.10, 47.1, 18446744073709551615, 'ab', 'true', 'x',
   '2024-05-06', '2024-05-06 07:08:09', '2024-05-06 07:08:09.500', '2024-05-06 07:08:09',
   ['a', 'b"c'], {'k': 1}, (1, 'x')),
  (2, false, 'false', 123456792, 131072.02, 0, 0, 18446744073709551614, 'abc', '1', 'X',
   '2024-05-07', '2024-05-06 07:08:10', '2024-05-06 07:08:09', '2024-05-06 00:00:00',
   ['a'], {}, (2, 'x')),
  (3, false, '1', 131072.02, 1e21, 47.11, 47.1001, 9007199254740993, '1', '', '',
   '1970-01-01', '2024-05-06 00:00:00', '2024-05-06 00:00:00', '1970-01-01 03:00:00',
   [], {'k': 2}, (1, 'y')),
  (4, true, '47.1', 1.5, 1.5e-7, -0.5, 100, 47, '', '1', 'true',
   '2024-05-06', '2024-05-06 07:08:09', '2024-05-06 07:08:09.050', '2024-05-06 07:08:09',
   [''], {'k': 1}, (1, 'x')),
  (5, true, '2024-05-06T07:08:09', 1.5e-7, 80, 100, 47.1, 0, 'a b', '1', '1',
   '2149-06-06', '2106-02-07 06:28:15', '1925-01-01 00:00:00.001', '2106-02-07 09:28:15',
   ['a', 'b"c'], {'k': 1, 'j': 2}, (0, ''));

CREATE USER reader IDENTIFIED BY 'reader';
CREATE USER steady IDENTIFIED BY 'steady' SETTINGS readonly = 2;
CREATE USER locked IDENTIFIED BY 'locked' SETTINGS readonly = 1;
CREATE USER capped IDENTIFIED BY 'capped' SETTINGS max_execution_time = 1 MAX 5;
GRANT SELECT ON other_db.* TO reader;
GRANT SELECT(id, name) ON shop.staff TO reader;
SQL
  for table in types numbers customers orders customer_orders kept_orders asked_with \
    '`odd"name`' '`مبيعات`' marks; do
    echo "GRANT SELECT ON shop.$table TO reader, steady, locked, capped;"
  done
}
for service in clickhouse clickhouse_25 clickhouse_24; do
  seed_clickhouse | "${COMPOSE[@]}" exec -T "$service" clickhouse-client --user root --password root --multiquery
done

run_tests() {
  echo "test-db: $1"
  MIJHAR_TEST_URL="mysql://reader:reader@127.0.0.1:$2/mijhar_test" \
  MIJHAR_TEST_DDL_URL="mysql://projection_ddl:projection_ddl@127.0.0.1:$2/projection_race" \
    cargo test -p bi-engine -p bi-server \
    --features bi-engine/live-db,bi-server/live-db "${@:3}"
}

run_tests "MySQL 8" "$MYSQL_PORT" "$@"
run_tests "MariaDB 11" "$MARIADB_PORT" "$@"

# The PostgreSQL tests are their own feature: MIJHAR_TEST_URL names another
# kind of server here, so the MySQL live tests must not run against it.
echo "test-db: PostgreSQL 17"
MIJHAR_TEST_URL="postgres://reader:reader@127.0.0.1:$POSTGRES_PORT/mijhar_test" \
  cargo test -p bi-engine --features bi-engine/live-postgres "$@"

run_clickhouse() {
  echo "test-db: ClickHouse $1"
  MIJHAR_TEST_URL="http://reader:reader@127.0.0.1:$2" \
    cargo test -p bi-engine --features bi-engine/live-clickhouse \
    --test live_clickhouse --test live_clickhouse_explorer --test pressing "${@:3}"
}

run_clickhouse 26.12 "$CLICKHOUSE_PORT" "$@"
run_clickhouse 25.8 "$CLICKHOUSE_25_PORT" "$@"
run_clickhouse 24.8 "$CLICKHOUSE_24_PORT" "$@"

# The builder's questions are compared between the servers, so they need all of
# them at once. Last, because it sets the clock of MySQL and MariaDB to UTC.
echo "test-db: the question builder on every kind"
MIJHAR_TEST_MYSQL_URL="mysql://reader:reader@127.0.0.1:$MYSQL_PORT/mijhar_test" \
MIJHAR_TEST_MARIADB_URL="mysql://reader:reader@127.0.0.1:$MARIADB_PORT/mijhar_test" \
MIJHAR_TEST_POSTGRES_URL="postgres://reader:reader@127.0.0.1:$POSTGRES_PORT/mijhar_test" \
MIJHAR_TEST_SQLITE_URL="sqlite://$SQLITE_DIR/builder.db" \
MIJHAR_TEST_CLICKHOUSE_URL="http://reader:reader@127.0.0.1:$CLICKHOUSE_PORT" \
MIJHAR_TEST_CLICKHOUSE_25_URL="http://reader:reader@127.0.0.1:$CLICKHOUSE_25_PORT" \
MIJHAR_TEST_CLICKHOUSE_24_URL="http://reader:reader@127.0.0.1:$CLICKHOUSE_24_PORT" \
  cargo test -p bi-server --features bi-server/live-builder --test builder_live "$@"
