-- The Trino twin of scripts/mem-seed.sql: the same `big` table of 200,000
-- rows, in the schema `memdb` of the catalog that keeps its tables in memory.
CREATE SCHEMA memory.memdb;

CREATE TABLE memory.memdb.big AS
  SELECT CAST(n AS integer) AS id,
         CAST('row-' || lpad(CAST(n AS varchar), 8, '0') || '-' || rpad('x', 80, 'x') AS varchar(100)) AS label,
         CAST(n * 1.25 AS decimal(12, 2)) AS amount
  FROM (
    SELECT k * 1000 + m AS n
    FROM UNNEST(sequence(0, 199)) AS a (k), UNNEST(sequence(1, 1000)) AS b (m)
  );
