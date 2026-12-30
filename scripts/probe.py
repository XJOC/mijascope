"""Temporary: how rows with all their columns are sorted.  probe.py <version> <accounts|open>"""
from asking import *

def timed(sql, *a, **k):
    g = show(sql, *a, **k); print('        seconds', g.seconds); return g

P = lambda t, v: {'type': t, 'value': v}
W = lambda *keys: 'ORDER BY ROW_NUMBER() OVER (ORDER BY ' + ', '.join(f'{k} IS NULL, {k} DESC' if d == 'd' else f'{k} IS NULL DESC, {k} ASC' for k, d in keys) + ')'
AUTO = {'maxSubqueryBytes': 'auto', 'sqlOuterLimit': 1001}
T, S, I, TIME = '"orders"."total"', '"orders"."status"', '"orders"."id"', '"orders"."__time"'

section('all the columns, sorted')
for sql in [f'SELECT "orders".* FROM "orders" {W((T, "d"))} LIMIT 3', f'SELECT "orders".* FROM "orders" {W((T, "a"))}', f'SELECT "orders".* FROM "orders" {W((S, "a"), (I, "d"))}', f'SELECT "orders".* FROM "orders" {W((S, "d"))}', f'SELECT "orders".* FROM "orders" {W((TIME, "d"), (I, "a"))}', f'SELECT "orders".* FROM "orders" {W((I, "a"), (TIME, "d"))}',
            f'SELECT "orders".* FROM "orders" WHERE {T} IS NOT NULL {W((T, "d"))}', f'SELECT "orders".* FROM "orders" WHERE 1 = 1 {W((T, "d"))}', f'SELECT "orders".* FROM "orders" WHERE 1 = 1 AND {T} IS NOT NULL {W((T, "d"))}',
            f'SELECT "__time", "id", "customer_id", "status", "total", "discount", "delivered_on", "seen_ms" FROM "orders" {W((chr(34) + "total" + chr(34), "d"))} LIMIT 2', f'SELECT "orders"."id", ({T} * 2) AS "twice" FROM "orders" {W((f"({T} * 2)", "d"))} LIMIT 2',
            f'SELECT "step_1".* FROM (SELECT "orders".* FROM "orders") AS "step_1" {W((chr(34) + "step_1" + chr(34) + ".total", "d"))} LIMIT 2', f'SELECT "step_1".* FROM (SELECT "orders"."id", {T} FROM "orders" WHERE {T} > 0) AS "step_1" {W((chr(34) + "step_1" + chr(34) + ".total", "a"))} LIMIT 2',
            f'SELECT "step_1".* FROM (SELECT {S} AS "status", COUNT(*) AS "n" FROM "orders" GROUP BY {S}) AS "step_1" {W((chr(34) + "step_1" + chr(34) + ".n", "d"), (chr(34) + "step_1" + chr(34) + ".status", "a"))} LIMIT 3', 'SELECT "step_1".* FROM (SELECT "orders"."status" AS "status", COUNT(*) AS "n" FROM "orders" GROUP BY "orders"."status") AS "step_1" ORDER BY "step_1"."n" DESC, "step_1"."status" ASC LIMIT 3',
            f'SELECT "orders".* FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" {W((chr(34) + "customers" + chr(34) + ".city", "d"), (I, "a"))} LIMIT 3', f'SELECT "orders".*, "customers".* FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" {W((T, "d"))} LIMIT 2',
            f'SELECT * FROM (SELECT "orders".* FROM "orders" {W((T, "d"))}) AS "t" WHERE "t"."status" = \'pending\' LIMIT 5', f'SELECT COUNT(*) FROM (SELECT "orders".* FROM "orders" {W((T, "d"))} LIMIT 3) AS "t"', f'SELECT "orders".* FROM "orders" {W((T, "d"))} LIMIT 2 OFFSET 2', f'SELECT "orders".* FROM "orders" WHERE {I} < 0 {W((T, "d"))}',
            'SELECT "orders".* FROM "orders" ORDER BY "orders"."__time" DESC LIMIT 2', 'SELECT "orders"."id", "orders"."status" FROM "orders" ORDER BY "orders"."__time" ASC', 'SELECT "step_1".* FROM (SELECT "orders".* FROM "orders" WHERE "orders"."id" < 4) AS "step_1" ORDER BY "step_1"."__time" DESC LIMIT 2', 'SELECT "orders".* FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" ORDER BY "orders"."__time" DESC LIMIT 2',
            'SELECT "step_1".* FROM (SELECT "orders"."id" AS "x", "orders"."__time" AS "y" FROM "orders" LIMIT 4) AS "step_1" ORDER BY "step_1"."y" DESC LIMIT 2']:
    a = show(sql, {}, rows=9)
    b = ask(sql, AUTO)
    if (a.status, a.rows) != (b.status, b.rows): print('      with auto:', why(b) if b.status != 200 else b.rows)

section('every type, sorted')
for table, keys in [('kinds', ['a_long', 'a_bool', 'a_float', 'a_double', 'a_text', 'a_many', 'a_longs', 'a_texts', 'a_json']), ('rolled', ['page', 'hits', 'people', 'spent']), ('words', ['word'])]:
    for key in keys:
        for ctx in [{}, AUTO]: show(f'SELECT * FROM "{table}" {W((chr(34) + key + chr(34), "d"))} LIMIT 4', ctx, rows=1, tag=f'{table} by {key} {ctx}')

section('a page of a table')
NAMES = '"__time", "id", "customer_id", "status", "total", "discount", "delivered_on", "seen_ms"'
for sql, params in [(f'SELECT {NAMES} FROM "orders" WHERE LOWER(CAST("status" AS VARCHAR)) LIKE LOWER(?) ESCAPE \'!\' {W((chr(34) + "total" + chr(34), "d"))} LIMIT ? OFFSET ?', [P('VARCHAR', '%PEN%'), P('BIGINT', 51), P('BIGINT', 0)]), (f'SELECT {NAMES} FROM "orders" WHERE LOWER(CAST("id" AS VARCHAR)) LIKE LOWER(?) ESCAPE \'!\' AND "status" = ? LIMIT ? OFFSET ?', [P('VARCHAR', '%5%'), P('VARCHAR', 'pending'), P('BIGINT', 51), P('BIGINT', 0)]), (f'SELECT {NAMES} FROM "orders" WHERE "id" = ? {W((chr(34) + "total" + chr(34), "a"))} LIMIT ?', [P('VARCHAR', '5'), P('BIGINT', 100001)]), (f'SELECT {NAMES} FROM "orders" ORDER BY "__time" DESC LIMIT ? OFFSET ?', [P('BIGINT', 2), P('BIGINT', 1)]),
                    (f'SELECT {NAMES} FROM "orders" WHERE LOWER(CAST("__time" AS VARCHAR)) LIKE LOWER(?) ESCAPE \'!\' LIMIT ?', [P('VARCHAR', '%2024-02%'), P('BIGINT', 5)]), ('SELECT "a_long" FROM "kinds" WHERE LOWER(CAST("a_double" AS VARCHAR)) LIKE LOWER(?) ESCAPE \'!\'', [P('VARCHAR', '%1.0e30%')]), ('SELECT "id", "word" FROM "words" WHERE LOWER(CAST("word" AS VARCHAR)) LIKE LOWER(?) ESCAPE \'!\' LIMIT ?', [P('VARCHAR', '%!%%'), P('BIGINT', 9)]),
                    ('SELECT DISTINCT "status" FROM "orders" WHERE "status" IS NOT NULL ORDER BY 1 LIMIT 1000', None), ('SELECT DISTINCT "orders"."status" FROM "orders" WHERE "orders"."status" IS NOT NULL ORDER BY "orders"."status" LIMIT 1000', None), ('SELECT DISTINCT "city", "id" FROM "customers" WHERE "city" IS NOT NULL AND "id" = ? ORDER BY "city"', [P('VARCHAR', '1')]), ('SELECT DISTINCT "id", "city" FROM "customers" WHERE "id" IS NOT NULL ORDER BY "id"', None), ('SELECT COUNT(*) AS "total", COUNT("status") AS "filled", COUNT(DISTINCT "status") AS "kinds" FROM "orders"', None)]:
    show(sql, AUTO, params, rows=3, tag=f'{sql}  <= {[p["value"] for p in params or []]}')

section('250,000 rows')
BIG = '"big".*'
for ctx in [{}, AUTO]:
    print('  -- with', ctx)
    for sql in [f'SELECT "big".* FROM "big" {W((chr(34) + "big" + chr(34) + ".amount", "d"))} LIMIT 50', f'SELECT "big".* FROM "big" {W((chr(34) + "big" + chr(34) + ".grp", "a"))} LIMIT 50', f'SELECT "big".* FROM "big" WHERE "big"."few" = 3 {W((chr(34) + "big" + chr(34) + ".amount", "d"))} LIMIT 50', 'SELECT "big"."few", COUNT(*) AS "n" FROM "big" LEFT JOIN "orders" ON "orders"."id" = "big"."few" GROUP BY "big"."few" ORDER BY "n" DESC']: timed(sql, ctx, rows=1)
for ctx in [{'useGroupingSetForExactDistinct': True}, {'useGroupingSetForExactDistinct': False}, {'useGroupingSetForExactDistinct': False, 'maxSubqueryBytes': 'auto'}, {'useGroupingSetForExactDistinct': True, 'maxSubqueryBytes': 'auto'}] * 2:
    print('  -- with', ctx)
    for sql in ['SELECT "big"."grp" AS "g", COUNT(DISTINCT "big"."few") AS "a", COUNT(DISTINCT "big"."id") AS "b" FROM "big" GROUP BY "big"."grp" ORDER BY "a" DESC, "g" ASC LIMIT 3', 'SELECT COUNT(DISTINCT "big"."grp") AS "a", COUNT(DISTINCT "big"."id") AS "b" FROM "big"', 'SELECT COUNT(DISTINCT "big"."grp") AS "a" FROM "big"']: timed(sql, ctx, rows=1)

section('texts a card may hold')
for sql in ['SELECT 1 AS "a" WHERE \'x\' = ?', 'SELECT ? AS "a"', 'SELECT CONCAT(?, \'b\') AS "a"', 'SELECT COUNT(*) FROM "orders" WHERE "status" IN (?, ?)', 'SELECT COUNT(*) FROM "orders" WHERE "__time" >= CAST(? AS DATE)', 'SELECT COUNT(*) FROM "orders" WHERE "__time" >= ?', 'SELECT COUNT(*) FROM "orders" WHERE CAST("__time" AS DATE) >= ?', 'SELECT COUNT(*) FROM "orders" WHERE "delivered_on" >= ?', 'SELECT COUNT(*) FROM "orders" WHERE TIME_FORMAT("__time", \'yyyy-MM-dd\') = ?']:
    n = sql.count('?'); show(sql, params=[P('VARCHAR', '2024-02-29')] * n)
for v in [P('BIGINT', 5), P('DOUBLE', 2.5), P('BIGINT', -9223372036854775808), P('DOUBLE', 1e300), P('BIGINT', 9223372036854775808), P('VARCHAR', 'ب'), P('VARCHAR', ''), P('VARCHAR', "a'b\\n\u0000c")]: show('SELECT ? AS "a", "id" FROM "orders" LIMIT 1', params=[v], tag=f'SELECT ? <= {v}')
print('\nthe end')
