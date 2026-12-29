"""The same sample shop as a SQLite file: shop-file.py <path>."""
import datetime
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
db.executescript("""
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, city TEXT, joined_on DATE);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), ordered_at DATETIME, status TEXT, total REAL);
""")
day, start = datetime.date(2026, 1, 1), datetime.datetime(2026, 10, 1)
db.executemany("INSERT INTO customers VALUES (?,?,?,?)", [
    (i, f"Customer {i}", ("Riyadh", "Jeddah", "Dammam", "Abha")[i % 4], str(day + datetime.timedelta(days=i))) for i in range(1, 61)])
db.executemany("INSERT INTO orders VALUES (?,?,?,?,?)", [
    (i, 1 + i % 60, str(start + datetime.timedelta(hours=2 * i)), ("paid", "sent", "returned")[i % 3], 40 + (i * 37) % 460) for i in range(1, 901)])
db.commit()
db.close()
