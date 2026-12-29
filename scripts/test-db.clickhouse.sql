-- The data of the live ClickHouse tests, the same ideas as in test-db.sh. The
-- tables are sorted by `id`, as a page of the explorer is; one is sorted by
-- names that need quotes, one is let to the reader in part, and one not at all.
-- Each account after the first is at another level of `readonly`, or has a
-- limit it may not raise.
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
-- One row for each number, once `FINAL` or the server puts its rows together.
CREATE TABLE shop.versions (id Int32, price Int32, version Int32)
  ENGINE = ReplacingMergeTree(version) ORDER BY id;
INSERT INTO shop.versions VALUES (1, 10, 1), (2, 20, 1);
INSERT INTO shop.versions VALUES (1, 15, 2);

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
GRANT SELECT ON shop.types TO reader, steady, locked, capped;
GRANT SELECT ON shop.numbers TO reader, steady, locked, capped;
GRANT SELECT ON shop.customers TO reader, steady, locked, capped;
GRANT SELECT ON shop.orders TO reader, steady, locked, capped;
GRANT SELECT ON shop.customer_orders TO reader, steady, locked, capped;
GRANT SELECT ON shop.kept_orders TO reader, steady, locked, capped;
GRANT SELECT ON shop.asked_with TO reader, steady, locked, capped;
GRANT SELECT ON shop.`odd"name` TO reader, steady, locked, capped;
GRANT SELECT ON shop.`مبيعات` TO reader, steady, locked, capped;
GRANT SELECT ON shop.marks TO reader, steady, locked, capped;
GRANT SELECT ON shop.versions TO reader, steady, locked, capped;
