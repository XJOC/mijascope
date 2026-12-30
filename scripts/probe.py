"""Temporary: pressed values, searches and sorts on every type.  probe.py <version> <accounts|open>"""
from asking import *

P = lambda t, v: {'type': t, 'value': v}
V = lambda *vs: [P('VARCHAR', v) for v in vs]
W = lambda *keys: 'ORDER BY ROW_NUMBER() OVER (ORDER BY ' + ', '.join(f'{k} IS NULL, {k} DESC' if d == 'd' else f'{k} IS NULL DESC, {k} ASC' for k, d in keys) + ')'
q = lambda n: f'"{n}"'

section('two lines before the rows')
import http.client as hc
conn = hc.HTTPConnection('127.0.0.1', 8888, timeout=60)
for extra in [{'sqlTypesHeader': True}, {'typesHeader': True}, {}]:
    conn.request('POST', '/druid/v2/sql', body=json.dumps({'query': 'SELECT "id", "total" FROM "orders" LIMIT 1', 'resultFormat': 'arrayLines', 'header': True, **extra}).encode(), headers=head())
    print(' ', extra, conn.getresponse().read())

section('a pressed value on every type')
SOURCE = '''(SELECT "a_long", "a_float", "a_double", "a_text", "a_many", "a_json", "a_longs", "a_texts", "__time" AS "at", CAST("__time" AS DATE) AS "day", "a_long" > 0 AS "yes", CAST("a_double" AS DECIMAL) AS "money", CAST("a_text" AS CHAR(5)) AS "char" FROM "kinds") AS "t"'''
show(f'SELECT * FROM {SOURCE}', rows=3, native=True, tag='the rows')
for name, values in [('a_long', ['5', '-5', '9223372036854775807', 'abc', '1.0', 'true', '1.5']), ('a_float', ['0.1', '0', '16777216', 'abc']), ('a_double', ['1e+30', '1e30', '1.0E30', '0.1', '0']), ('money', ['1e+30', '0.1', '0']), ('a_text', ['', 'true', 'abc']), ('a_many', ['a', 'b', '["a","b"]', 'c']), ('at', ['2024-05-06T07:08:09.123', '2024-05-06 07:08:09.123', '2024-05-06T00:00:00', '2024-05-06', 'abc']), ('day', ['2024-05-06', '2024-05-06T00:00:00', 'abc']), ('yes', ['true', 'false', '1', 'abc']), ('char', ['ab', 'ab   ', '     ']), ('a_json', ['{"a":1}', '1']), ('a_longs', ['[1,2]', '1']), ('a_texts', ['["a"]', 'a'])]:
    for value in values:
        for form in ['"t".{c} = ?', 'CAST("t".{c} AS VARCHAR) = ?']: show(f'SELECT COUNT(*) FROM {SOURCE} WHERE ' + form.replace('{c}', q(name)), params=V(value), rows=1, tag=f'{form.replace("{c}", name)}  <= {value!r}')
show(f'SELECT CAST("a_long" AS VARCHAR), CAST("a_float" AS VARCHAR), CAST("a_double" AS VARCHAR), CAST("a_many" AS VARCHAR), CAST("at" AS VARCHAR), CAST("day" AS VARCHAR), CAST("yes" AS VARCHAR), CAST("money" AS VARCHAR), CAST("char" AS VARCHAR) FROM {SOURCE}', tag='all as texts')
for form in ['TO_JSON_STRING("a_json")', 'TO_JSON_STRING("a_longs")', 'TO_JSON_STRING("a_texts")', 'TO_JSON_STRING("a_many")', 'TO_JSON_STRING("a_text")', 'ARRAY_TO_STRING("a_longs", \',\')', 'MV_TO_STRING("a_many", \',\')', 'CAST("a_json" AS VARCHAR)', 'CAST("a_longs" AS VARCHAR)', 'TO_JSON_STRING("yes")', 'TO_JSON_STRING("at")', 'TO_JSON_STRING("a_double")']:
    show(f'SELECT {form} AS "v" FROM {SOURCE}')
    show(f"SELECT COUNT(*) FROM {SOURCE} WHERE LOWER({form}) LIKE LOWER(?) ESCAPE '!'", params=V('%a%'))
for form in ['CAST("people" AS VARCHAR)', 'TO_JSON_STRING("people")', '"people" = ?', '"people" IS NULL', 'HYPER_UNIQUE("people")']: show(f'SELECT {form} AS "v" FROM "rolled"', params=V('a') if '?' in form else None)

section('which columns keep whole rows from being sorted')
for names in [['a_long', 'a_json'], ['a_long', 'a_longs'], ['a_long', 'a_texts'], ['a_long', 'a_many'], ['a_long', 'a_text', 'a_double']]:
    show(f'SELECT {", ".join(map(q, names))} FROM "kinds" {W((q("a_long"), "d"))} LIMIT 4', rows=2)
for sql in [f'SELECT "__time", "page", "hits" FROM "rolled" {W((q("hits"), "d"))} LIMIT 4', 'SELECT * FROM "kinds" ORDER BY "__time" DESC LIMIT 2', 'SELECT * FROM "rolled" ORDER BY "__time" ASC LIMIT 2']: show(sql, rows=2)

section('exact counts by a group that may be empty')
for ctx in [{'useGroupingSetForExactDistinct': True}, {'useGroupingSetForExactDistinct': False}]:
    for sql in ['SELECT "status", COUNT(DISTINCT "customer_id") AS "a", COUNT(DISTINCT "id") AS "b", SUM("total") AS "c", COUNT(*) AS "n" FROM "orders" GROUP BY "status" ORDER BY "status" ASC', 'SELECT CAST(FLOOR("__time" TO MONTH) AS DATE) AS "m", "status", COUNT(DISTINCT "customer_id") AS "a", COUNT(DISTINCT "id") AS "b", AVG(CAST("total" AS DOUBLE)) AS "c" FROM "orders" GROUP BY CAST(FLOOR("__time" TO MONTH) AS DATE), "status" ORDER BY 1, 2', 'SELECT COUNT(DISTINCT "status") AS "a", COUNT(DISTINCT CASE WHEN "id" > 2 THEN "id" END) AS "b", SUM("total") AS "c" FROM "orders"']: show(sql, ctx, rows=9)
print('\nthe end')
