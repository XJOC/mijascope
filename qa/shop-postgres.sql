CREATE TABLE customers (id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name VARCHAR(80), city VARCHAR(40), joined_on DATE);
CREATE TABLE orders (id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id INT REFERENCES customers(id), ordered_at TIMESTAMP, status VARCHAR(20), total NUMERIC(10,2));
INSERT INTO customers (name, city, joined_on)
  SELECT 'Customer ' || i, (ARRAY['Riyadh', 'Jeddah', 'Dammam', 'Abha'])[1 + i % 4], DATE '2026-01-01' + i FROM generate_series(1, 60) i;
INSERT INTO orders (customer_id, ordered_at, status, total)
  SELECT 1 + i % 60, TIMESTAMP '2026-10-01' + i * INTERVAL '2 hours', (ARRAY['paid', 'sent', 'returned'])[1 + i % 3], 40 + (i * 37) % 460 FROM generate_series(1, 900) i;
CREATE ROLE reader LOGIN PASSWORD 'sample-reader';
GRANT USAGE ON SCHEMA public TO reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO reader;
