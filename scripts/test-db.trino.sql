-- The data of the live Trino and Presto tests, the same ideas as in test-db.sh,
-- in the memory of the server. Both read this one file, so it holds no word that
-- only one of them knows. What the reader may not see on Trino is said in the
-- compose file; Presto has no such rules here.
CREATE SCHEMA memory.shop;
CREATE SCHEMA memory.other;

CREATE TABLE memory.shop.types AS SELECT * FROM (VALUES
  (1, CAST(-128 AS tinyint), CAST(32767 AS smallint), CAST(-2147483648 AS integer), 9223372036854775807,
   DECIMAL '-1234567890123456.7891', DECIMAL '12345678901234567890123456789012345678',
   CAST(0.1 AS real), 3.5e0, true, CAST('مرحبا بالعالم' AS varchar), CAST('abc' AS varchar(100)),
   CAST('ab' AS char(4)), X'00ff10', JSON '{"a":[1,"ب"]}', DATE '2024-02-29', TIME '07:08:09',
   TIMESTAMP '2024-05-06 07:08:09.500', TIMESTAMP '2024-05-06 07:08:09.500 UTC',
   TIMESTAMP '2024-05-06 07:08:09.000 Asia/Riyadh', INTERVAL '2' DAY, INTERVAL '3' MONTH,
   UUID 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', IPADDRESS '10.0.0.1', ARRAY[1, NULL, 3],
   MAP(ARRAY['k'], ARRAY[1]), CAST(ROW(1, 'a') AS row(x integer, y varchar))),
  (2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)
) AS t (id, c_tiny, c_small, c_int, c_big, c_dec, c_wide, c_real, c_double, c_bool, c_text,
  c_varchar, c_char, c_bytes, c_json, c_date, c_time, c_stamp, c_zoned, c_riyadh, c_days,
  c_months, c_uuid, c_ip, c_array, c_map, c_row);

CREATE TABLE memory.shop.numbers AS
  SELECT CAST(n AS integer) AS n FROM UNNEST(sequence(1, 1000)) AS t (n);
CREATE TABLE memory.shop.customers AS
  SELECT n AS id, concat('عميل ', CAST(n AS varchar)) AS name FROM memory.shop.numbers WHERE n <= 10;
CREATE TABLE memory.shop.orders AS
  SELECT n AS id, n % 10 + 1 AS customer_id,
         CASE WHEN n % 25 = 0 THEN '50% off' WHEN n % 20 = 0 THEN 'a_b'
              ELSE concat('order ', CAST(n AS varchar)) END AS note
  FROM memory.shop.numbers WHERE n <= 100;
CREATE VIEW memory.shop.customer_orders AS
  SELECT customer_id, count(*) AS orders FROM memory.shop.orders GROUP BY customer_id;
CREATE TABLE memory.shop."odd""name" AS SELECT * FROM (VALUES 1, 2) AS t ("odd""col");
CREATE TABLE memory.shop."مبيعات" AS
  SELECT * FROM (VALUES (3, 'ب', DATE '2024-01-01'), (2, 'أ', DATE '2024-02-01'), (1, 'أ', DATE '2024-01-01'))
    AS t (amount, "المدينة", "day of sale");
CREATE TABLE memory.shop.staff AS SELECT 1 AS id, 'سارة' AS name, 9000 AS salary;
CREATE TABLE memory.shop.hidden AS SELECT 1 AS id;
CREATE TABLE memory.other.secret AS SELECT 1 AS id;

-- Cells the page spells in its own way, each beside the ones it could be taken
-- for: a press on one opens its rows and no others.
CREATE TABLE memory.shop.marks AS
SELECT id, yes, word, CAST(f AS real) AS f, CAST(d AS double) AS d,
  CAST(price AS decimal(10, 2)) AS price, CAST(big AS bigint) AS big, CAST(code AS char(3)) AS code,
  CAST(day AS date) AS day, CAST(moment AS timestamp) AS moment,
  CAST(zoned AS timestamp with time zone) AS zoned, CAST(clock AS time) AS clock,
  CAST(address AS ipaddress) AS address, json_parse(doc) AS doc,
  CAST(json_parse(list) AS array(varchar)) AS list, CAST(json_parse(dict) AS map(varchar, integer)) AS dict
FROM (VALUES
  (1, true, 'true', '0.1', '131072.015625', '47.10', '9223372036854775807', 'ab', '2024-05-06',
   '2024-05-06 07:08:09.500', '2024-05-06 07:08:09 UTC', '07:08:09', '10.0.0.1', 'true',
   '["a", "b\"c"]', '{"k": 1}'),
  (2, false, 'false', '123456792', '131072.02', '0', '9223372036854775806', 'abc', '2024-05-07',
   '2024-05-06 07:08:09', '2024-05-06 07:08:09.500 UTC', '07:08:09.500', '::1', 'false',
   '["a"]', '{}'),
  (3, false, '1', '131072.02', '1e21', '47.11', '9007199254740993', '1', '1970-01-01',
   '2024-05-06 00:00:00', '2024-05-06 10:08:09 +03:00', '00:00:00', '2001:db8::1', '"paid"',
   '[]', '{"k": 2}'),
  (4, true, '47.1', '1.5', '1.5e-7', '-0.5', '47', '', '2024-05-06',
   '2024-05-06 07:08:09.050', '2024-05-06 10:08:09 Asia/Riyadh', '23:59:59', NULL,
   '{"b": 1, "a": [1, "ب"]}', '[""]', '{"k": 1}'),
  (5, true, '2024-05-06T07:08:09', '1.5e-7', '80', '100', '0', 'a b', '2149-06-06',
   '1925-01-01 00:00:00.001', '2024-05-06 00:00:00 UTC', NULL, '10.0.0.2', '[1, 2]',
   '["a", "b\"c"]', '{"k": 1, "j": 2}')
) AS t (id, yes, word, f, d, price, big, code, day, moment, zoned, clock, address, doc, list, dict);
