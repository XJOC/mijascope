-- The ClickHouse twin of scripts/mem-seed.sql: the same `big` table of
-- 200,000 rows, in the database `memdb`.
CREATE DATABASE memdb;

CREATE TABLE memdb.big (
  id Int32,
  label String,
  amount Decimal(12, 2)
) ENGINE = MergeTree ORDER BY id;

INSERT INTO memdb.big (id, label, amount)
  SELECT number + 1 AS n, concat('row-', leftPad(toString(n), 8, '0'), '-', repeat('x', 80)), n * 1.25
  FROM numbers(200000);
