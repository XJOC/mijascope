CREATE TABLE customers (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(80), city VARCHAR(40), joined_on DATE);
CREATE TABLE orders (id INT PRIMARY KEY AUTO_INCREMENT, customer_id INT, ordered_at DATETIME, status VARCHAR(20), total DECIMAL(10,2),
  FOREIGN KEY (customer_id) REFERENCES customers(id));
INSERT INTO customers (name, city, joined_on)
  WITH RECURSIVE n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < 60)
  SELECT CONCAT('Customer ', i), ELT(1 + i % 4, 'Riyadh', 'Jeddah', 'Dammam', 'Abha'), DATE_ADD('2026-01-01', INTERVAL i DAY) FROM n;
INSERT INTO orders (customer_id, ordered_at, status, total)
  WITH RECURSIVE n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < 900)
  SELECT 1 + i % 60, DATE_ADD('2026-10-01', INTERVAL i * 2 HOUR), ELT(1 + i % 3, 'paid', 'sent', 'returned'), 40 + (i * 37) % 460 FROM n;
CREATE USER 'reader'@'%' IDENTIFIED BY 'sample-reader';
GRANT SELECT ON shop.* TO 'reader'@'%';
