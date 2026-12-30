"""Temporary: asks a real Druid what the design depends on.  probe.py <version> <accounts|open>"""
import base64, http.client, json, re, subprocess, sys, threading, time

VERSION, ACCOUNTS = sys.argv[1], sys.argv[2] == 'accounts'
MAJOR = int(VERSION.split('.')[0])
EXACT = {'useApproximateCountDistinct': False, 'useGroupingSetForExactDistinct': True, 'useApproximateTopN': False}


class Got(dict):
    __getattr__ = dict.get


def head(user='admin', password=None, **more):
    h = {'Content-Type': 'application/json'}
    if ACCOUNTS and user: h['Authorization'] = 'Basic ' + base64.b64encode(f'{user}:{user if password is None else password}'.encode()).decode()
    h.update(more)
    return h


def ask(sql, ctx=None, params=None, user='admin', headers=None, port=8888, fmt='arrayLines', path='/druid/v2/sql', timeout=120, exact=True, **more):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=timeout)
    began = time.time()
    context = {**(EXACT if exact else {}), **(ctx or {})}
    body = {'query': sql, 'resultFormat': fmt, 'header': True, 'typesHeader': True, 'sqlTypesHeader': True, 'context': context, **more}
    if params is not None: body['parameters'] = params
    conn.request('POST', path, body=json.dumps(body).encode(), headers=headers or head(user))
    r = conn.getresponse()
    first = time.time() - began
    try: raw = r.read()
    except http.client.IncompleteRead as cut: raw = cut.partial; print('     (the connection was cut)')
    out = Got(status=r.status, headers=dict(r.getheaders()), raw=raw, first=round(first, 3), seconds=round(time.time() - began, 3), rows=[], names=None, native=None, types=None, whole=raw.endswith(b'\n\n'))
    if r.status == 200 and fmt == 'arrayLines':
        lines = raw.split(b'\n')
        parse = lambda s: json.loads(s, parse_float=lambda x: 'F:' + x, parse_int=lambda x: 'I:' + x, parse_constant=lambda x: 'C:' + x)
        try:
            got = [parse(l) for l in lines if l]
            out['names'], out['native'], out['types'], out['rows'] = got[0], got[1], got[2], got[3:]
        except Exception as e: out['odd'] = f'{type(e).__name__} {e} {raw[-300:]!r}'
    return out


def why(g):
    try:
        e = json.loads(g.raw)
        return f"HTTP {g.status} {e.get('error')} / {e.get('errorCode') or e.get('errorClass')} / {e.get('category')} / {e.get('persona')} : {str(e.get('errorMessage'))[:330]!r}"
    except Exception: return f'HTTP {g.status} {g.raw[:300]!r}'


def show(sql, *a, rows=6, tag='', native=False, **k):
    try: g = ask(sql, *a, **k)
    except Exception as x: print('  !!', tag or sql[:200], '=>', type(x).__name__, str(x)[:200]); return Got(rows=[], status=0, raw=b'')
    name = tag or sql.replace('\n', '⏎').replace('\r', '␍')[:420]
    if g.status != 200: print('  ✗', name, '=>', why(g))
    elif g.odd: print('  ?', name, '=>', g.odd)
    else:
        types = ', '.join(f'{n}:{t}' + (f'({o})' if native else '') for n, t, o in zip(g.names, g.types, g.native))
        print('  ✓', name, '=>', types, '|', json.dumps(g.rows[:rows], ensure_ascii=False)[:700], f'({len(g.rows)})' if len(g.rows) > rows else '', '' if g.whole else 'NOT WHOLE')
    return g


def section(name): print(f'\n######## {VERSION} {"accounts" if ACCOUNTS else "open"} · {name}', flush=True)


def plan(sql, params=None, ctx=None):
    """What reaches the segments: the kind of the query, its times and its filter."""
    g = ask('EXPLAIN PLAN FOR ' + sql, ctx, params, fmt='array')
    if g.status != 200: print('  ✗ plan', sql[:260], '=>', why(g)); return
    text = json.loads(g.raw)[3][0] if len(json.loads(g.raw)) > 3 else g.raw.decode()
    kinds = re.findall(r'"queryType":"(\w+)"', text); times = re.findall(r'"intervals":\["([^"]*)"', text)
    rest = [m for m in re.findall(r'"filter":(\{.*?\}),"(?:aggregations|granularity|dimensions|columns|resultFormat|context|virtualColumns|descending)', text)]
    virtual = re.findall(r'"expression":"((?:[^"\\]|\\.)*)"', text); grain = re.findall(r'"granularity":(\{[^{}]*\}|"\w+")', text)
    print('  plan', sql[:330], '=>', kinds, 'times', times, 'filter', [f[:230] for f in rest], 'worked out', virtual[:6], 'by', grain[:3])


section('raw answers')
for sql in ['SELECT id, status, total, __time FROM orders ORDER BY __time', 'SELECT id FROM orders WHERE id = 77', "SELECT 1 AS x, 2 AS x, 'مرحبا' AS \"مدينة\", 3", 'SELECT nope FROM orders', 'SELEC 1']:
    g = ask(sql); print('  ', sql, g.status, g.headers); print('     ', g.raw[:900])
for more in [{'header': False, 'typesHeader': False, 'sqlTypesHeader': False}, {'typesHeader': False}, {'fmt': 'object'}, {'fmt': 'array'}, {'fmt': 'objectLines'}, {'fmt': 'csv'}]:
    fmt = more.pop('fmt', 'arrayLines'); g = ask('SELECT id, status FROM orders WHERE id < 3', fmt=fmt, **more); print('  ', fmt, more, g.status, g.raw[:300])
for port in (8888, 8082):
    for path in ('/druid/v2/sql', '/druid/v2/sql/', '/druid/v2/sql/nope', '/druid/v2', '/status', '/', '/druid/v2/sql/engines', '/druid/v2/sql/queries'):
        for method in ('GET', 'POST'):
            c = http.client.HTTPConnection('127.0.0.1', port, timeout=9); c.request(method, path, body=b'{"query":"SELECT 1"}' if method == 'POST' else None, headers=head()); r = c.getresponse(); b = r.read(); print('  ', port, method, path, r.status, dict(r.getheaders()).get('Location'), b[:170])
for tag, body, h in [('empty', b'', head()), ('not json', b'nope', head()), ('unknown field', b'{"query":"SELECT 1","nope":1}', head()), ('plain text', b'SELECT 1', head(**{'Content-Type': 'text/plain'})), ('no content type', b'{"query":"SELECT 1"}', {k: v for k, v in head().items() if k != 'Content-Type'}), ('gzip asked', b'{"query":"SELECT 1"}', head(**{'Accept-Encoding': 'gzip'}))]:
    c = http.client.HTTPConnection('127.0.0.1', 8888, timeout=9); c.request('POST', '/druid/v2/sql', body=body, headers=h); r = c.getresponse(); print('  ', tag, r.status, dict(r.getheaders()), r.read()[:300])

section('what it tells of its tables')
show('SELECT * FROM INFORMATION_SCHEMA.SCHEMATA', rows=20)
show("SELECT * FROM INFORMATION_SCHEMA.TABLES", rows=60)
show("SELECT * FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'druid'", rows=3)
g = show("SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, IS_NULLABLE, DATA_TYPE, JDBC_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'druid' ORDER BY TABLE_NAME, ORDINAL_POSITION", rows=1)
for row in g.rows: print('     ', row)
show("SELECT c.TABLE_NAME, c.COLUMN_NAME, t.TABLE_TYPE FROM INFORMATION_SCHEMA.COLUMNS c JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME WHERE c.TABLE_SCHEMA = 'druid' ORDER BY 1, c.ORDINAL_POSITION LIMIT 3")
show('SELECT datasource, SUM(num_rows) AS n FROM sys.segments WHERE is_active = 1 GROUP BY datasource', rows=20)
show("SELECT t.TABLE_NAME, s.n FROM INFORMATION_SCHEMA.TABLES t LEFT JOIN (SELECT datasource, SUM(num_rows) AS n FROM sys.segments WHERE is_active = 1 GROUP BY datasource) s ON s.datasource = t.TABLE_NAME WHERE t.TABLE_SCHEMA = 'druid'", rows=20)
show('SELECT table_name FROM information_schema.tables'); show('SELECT "TABLE_NAME" FROM "INFORMATION_SCHEMA"."TABLES" WHERE "TABLE_SCHEMA" = \'nope\''); show('SELECT server, server_type, version FROM sys.servers', rows=9)

section('types')
TYPES = ['TRUE', '1', '-2147483648', '9223372036854775807', '9223372036854775808', '1.5', '1.50', '1e0', '1e10', '1e21', '1e-7', '0.1', 'CAST(0.1 AS FLOAT)', 'CAST(0.1 AS REAL)', 'CAST(1 AS DECIMAL(10,2))', 'CAST(1.005 AS DECIMAL(10,2))', 'CAST(5 AS TINYINT)', 'CAST(5 AS DOUBLE)', '1/0', '1/0.0', '1e0/0', '-1e0/0', '0e0/0', "'abc'", "CAST('ab' AS CHAR(5))", "CAST('ab' AS VARCHAR(5))", "''", 'NULL', 'CAST(NULL AS BIGINT)', "DATE '2024-02-29'", "DATE '0001-01-01'", "TIMESTAMP '2024-05-06 07:08:09'", "TIMESTAMP '2024-05-06 07:08:09.5'", "TIMESTAMP '2024-05-06 07:08:09.123456'", "TIMESTAMP '0001-01-01 00:00:00'", "TIMESTAMP '9999-12-31 00:00:00'", 'MILLIS_TO_TIMESTAMP(0)', 'CURRENT_DATE', 'CURRENT_TIMESTAMP', "TIME '07:08:09'", "INTERVAL '2' DAY", "ARRAY[1, 2]", "ARRAY['a\"b', 'ب']", "ARRAY[1.5, NULL]", "JSON_OBJECT(KEY 'a' VALUE 1)", "PARSE_JSON('{\"b\":1,\"a\":[1,2.50]}')", "X'00ff'", '5 / 2', '5 / 2.0', '7 % 4', 'MOD(-7, 4)', '9223372036854775807 + 1', "'1' = 1", 'CAST(\'x\' AS BIGINT)', "CAST('12.7' AS BIGINT)", 'CAST(2.7 AS BIGINT)', 'CAST(TRUE AS VARCHAR)', 'CAST(1.0 AS VARCHAR)', 'CAST(1e20 AS VARCHAR)', "CAST(TIMESTAMP '2024-05-06 07:08:09.5' AS VARCHAR)", "CAST(DATE '2024-05-06' AS VARCHAR)", "CAST('2024-05-06' AS DATE)", "CAST('2024-05-06 07:08:09' AS TIMESTAMP)", "CAST('2024-05-06T07:08:09Z' AS TIMESTAMP)", "CAST('2024-05-06' AS TIMESTAMP)"]
for x in TYPES: show(f'SELECT {x} AS v', native=True)
print('  -- the same over a table, where the servers of data work them out')
for x in ['total', 'id / 2', 'id / 2.0', 'total / 0', 'id / 0', 'total / NULLIF(0, 0)', 'CAST(id AS DOUBLE) / NULLIF(customer_id, 0)', 'CAST(total AS VARCHAR)', 'CAST(__time AS VARCHAR)', 'CAST(__time AS DATE)', 'CAST(status AS BIGINT)', "id = 1", "status = ''", 'CAST(delivered_on AS TIMESTAMP)', 'CAST(delivered_on AS DATE)', 'MILLIS_TO_TIMESTAMP(seen_ms)', 'TIME_PARSE(delivered_on)', "CONCAT(status, '-', id)", "status || '-'", 'UPPER(status)']: show(f'SELECT id, {x} AS v FROM orders', native=True, rows=9)
show('SELECT * FROM kinds', native=True); g = ask('SELECT * FROM kinds'); print('  raw', g.raw[:2500])
g = ask('SELECT * FROM kinds', {'sqlStringifyArrays': False}); print('  raw, arrays not as texts', g.raw[:2500])
show('SELECT * FROM rolled', native=True, rows=2); show("SELECT page, SUM(hits), SUM(spent), APPROX_COUNT_DISTINCT(people) FROM rolled GROUP BY page")
show('SELECT CAST(a_float AS DOUBLE), a_float = 0.1, a_float + 0, CAST(a_float AS VARCHAR) FROM kinds')

section('how the text is cut')
for sql in ["SELECT 1 // 2", "SELECT 1 // ' \n, 2 -- '", "SELECT 1 -- x\r, 2", "SELECT 1 -- x\n, 2", "SELECT 1 -- x\r\n, 2", "SELECT 1 /* /* */ , 2 */", "SELECT 1 /* a */ , 2", "SELECT 1 /*+ a */ , 2", "SELECT /*+ a */ 1", "SELECT 1 # x", r"SELECT 'a\', 'b'", r"SELECT 'it''s'", 'SELECT 1 AS "a""b"', "SELECT 1 AS `a`", "SELECT 1 AS [a]", "SELECT $$it's$$", "SELECT U&'\\0041'", "SELECT U&'!0041' UESCAPE '!'", 'SELECT 1 AS U&"\\0041"', "SELECT X'41 42'", "SELECT x '41'", "SELECT 1;", "SELECT 1 ;\n", "SELECT 1; SELECT 2", "SELECT 1;;",
            "SELECT 1_000", "SELECT 0x1F", "SELECT 1.", "SELECT .5", "SELECT 1e", "SELECT 1a", "SELECT 1 a", "SELECT\u00a01", "SELECT\u30001", "SELECT 1 AS é", "SELECT 1 AS مدينة", "SELECT\f1", "SELECT\v1", "SELECT 'a' 'b'", "SELECT 'a'\n'b'", "SELECT N'a'", "SELECT E'a'", "SELECT _UTF8'a'", "SELECT _latin1'a'", "SELECT B'1'", "SELECT r'a'", "SELECT ?", "SELECT :a", "SELECT 1 AS a@b", "SELECT 1 AS a:b", "SELECT 1 AS _a", "SELECT 1 AS a$b", 'SELECT 1 AS ""', "SELECT '\x00'", "SELECT 1 != 2, 1 <> 2", "SELECT 1 ^ 2", "SELECT 5 % 2", "SELECT 1 & 2", "SELECT 'a' || 'b'", "SELECT {fn UCASE('a')}", "SELECT {d '2024-01-01'}", "SELECT {ts '2024-01-01 00:00:00'}", "SELECT 1 => 2", "SELECT 1 == 1", "SELECT 'a' ~ 'b'", "SELECT 1::VARCHAR", "SELECT 1 /* never closed", "SELECT 'never closed", 'SELECT "never closed', "SET timeout = 5; SELECT 1", "SET useApproximateCountDistinct = TRUE;\nSELECT 1", "SELECT 1 -- ;", "SELECT 1 -- the end"]: show(sql)

print('  -- what its grammar says: comments that do not end where they seem to, words with a sign inside')
for sql in ["SELECT 1 /***/ , 2 /* */", "SELECT 1 /***/ , 2", "SELECT 1 /**/ , 2", "SELECT 1 /****/ , 2", "SELECT 1 /**/ , 2 /* */", "SELECT 1 /**a*/ , 2", "SELECT 1 /*/ , 2 */", "SELECT 1 /*/ , 2", "SELECT /*+ NO_HASH_JOIN */ 1", "SELECT /*+ a(b='c') */ 1", "SELECT 1 FROM orders /*+ a(b='c') */ LIMIT 1", "SELECT 1 /* + a */ , 2",
            r"SELECT E'a\'' || 'b'", r"SELECT e'a\'' || 'b'", r"SELECT e'a\n'", r"SELECT E 'a\''", 'SELECT 1 AS U&"\\0041"', "SELECT 'a' COLLATE a--b$c\n || 'x'", "SELECT 'a' COLLATE latin1$en_US", "SELECT 'a' COLLATE latin1$en_US$1 = 'a'", "SELECT 1 AS a#b", "SELECT 1 AS \"a\nb\"", "SELECT 'a\nb'", "SELECT _UTF16'a'", "SELECT _utf8 'a'", "SELECT u&'\\0041'", "SELECT n'a'", "SELECT CURRENT_USER", "SELECT USER", "SELECT SESSION_USER", "SELECT SYSTEM_USER", "SELECT CURRENT_ROLE", "SELECT CURRENT_CATALOG", "SELECT CURRENT_SCHEMA", "SELECT CURRENT_PATH", "SELECT SLEEP(1)",
            "SELECT 1 -- x\u2028, 2", "SELECT 1 -- x\u0085, 2", "SELECT 1 -- x\x0b, 2", "SELECT 1 -- x\x0c, 2", "SELECT 1 // x\r, 2", "SELECT 1\u200b", "SELECT 1\ufeff", "\ufeffSELECT 1", "SELECT 1 \x1a , 2", "SELECT 1 \x00 , 2"]: show(sql)

section('hostile texts come back as they are')
for t in ["' OR 1=1 --", "\\' OR 1=1 --", 'a\\', "''", "'", '"', '/*', '*/', '--', '//', ';', '$$', '\r', '\n', '\r\n', '\t', '%_!', '?', '{{x}}', '\u2028', '\U0001F600', 'e\u0301', '\u00a0', '\ufeff', "U&'", '\x01', '\x00', '\x7f', "' || CURRENT_TIMESTAMP || '", '${x}', '\\u0041']:
    g = ask("SELECT '" + t.replace("'", "''") + "' AS v, CHAR_LENGTH('" + t.replace("'", "''") + "')"); b = ask('SELECT CAST(? AS VARCHAR) AS v, ? AS w', params=[{'type': 'VARCHAR', 'value': t}] * 2)
    print('  ', 'written:', 'same' if g.rows and g.rows[0][0] == t else 'DIFFERENT', 'bound:', 'same' if b.rows and b.rows[0] == [t, t] else 'DIFFERENT', repr(t), g.rows, b.rows, '' if g.status == 200 else why(g), '' if b.status == 200 else why(b))
for n in (900000, 1100000, 6000000): g = ask("SELECT CHAR_LENGTH('" + 'x' * n + "')"); print('   a text of', n, g.status, g.rows, g.seconds, '' if g.status == 200 else why(g)[:300])

section('names')
for sql in ['SELECT ID FROM orders LIMIT 1', 'SELECT "id" FROM "orders" LIMIT 1', 'SELECT * FROM ORDERS LIMIT 1', 'SELECT id FROM druid.orders LIMIT 1', 'SELECT id FROM "druid"."orders" LIMIT 1', 'SELECT id FROM DRUID.orders LIMIT 1', 'SELECT id FROM druid.druid.orders LIMIT 1', 'SELECT id FROM nope.orders', 'SELECT * FROM lookup.country', 'SELECT * FROM sys.servers LIMIT 1', 'SELECT * FROM sys.segments LIMIT 1', 'SELECT * FROM "sys"."tasks" LIMIT 1', 'SELECT * FROM ext.x', 'SELECT * FROM view.x',
            'SELECT "Mixed Case", "{p}", "طلب", "a""b", "EXPR$0" FROM "Odd ""Name"', 'SELECT "Odd ""Name"."Mixed Case" AS "x" FROM "Odd ""Name"', 'SELECT * FROM "طلبات"', 'SELECT "city".* FROM "city"', 'SELECT "city"."city" FROM "city"', 'SELECT city.city FROM city', 'SELECT * FROM (SELECT 1 AS a, 2 AS "A") t', 'SELECT a FROM (SELECT 1 AS a, 2 AS "A") t', 'SELECT * FROM (SELECT o.id, c.id FROM orders o JOIN customers c ON c.id = o.customer_id) s', 'SELECT s.id FROM (SELECT o.id, c.id FROM orders o JOIN customers c ON c.id = o.customer_id) s', 'SELECT s.id0 FROM (SELECT o.id, c.id FROM orders o JOIN customers c ON c.id = o.customer_id) s',
            'SELECT druid.orders.id FROM druid.orders LIMIT 1', 'SELECT "orders"."id" FROM druid.orders LIMIT 1', "SELECT COUNT(*) FROM TABLE(APPEND('orders', 'customers'))", "SELECT COUNT(*) FROM TABLE(APPEND('orders'))"]: show(sql)

section('errors')
for sql in ['SELECT * FROM nope', 'SELECT nope FROM orders', "SELECT id = 'a' FROM orders", 'SELECT NOPE(1)', 'SELECT SUM(status) FROM orders', 'SELECT id, COUNT(*) FROM orders', 'SELECT * FROM orders o, customers c WHERE o.id > c.id', 'DROP TABLE orders', "INSERT INTO x SELECT * FROM orders PARTITIONED BY ALL", "REPLACE INTO x OVERWRITE ALL SELECT * FROM orders PARTITIONED BY ALL", 'DELETE FROM orders', 'SELECT STDDEV_POP(total) FROM orders', 'SELECT 1 FROM orders LIMIT -1', 'SELECT * FROM orders LIMIT 1 OFFSET 99', "SELECT TIME_FLOOR(__time, 'nope') FROM orders", 'EXPLAIN PLAN FOR SELECT 1', 'DESCRIBE orders', 'SHOW TABLES']: show(sql)

section('dates')
for sql in [
    'SELECT CURRENT_DATE, CURRENT_TIMESTAMP, FLOOR(CURRENT_DATE TO MONTH), TIME_FLOOR(CURRENT_DATE, \'P1M\'), DATE_TRUNC(\'month\', CURRENT_DATE), CAST(DATE_TRUNC(\'month\', CURRENT_DATE) AS DATE)',
    "SELECT __time, CAST(__time AS DATE), FLOOR(__time TO DAY), TIME_FLOOR(__time, 'P1D'), DATE_TRUNC('day', __time), CAST(FLOOR(__time TO MONTH) AS DATE), CAST(TIME_FLOOR(__time, 'P3M') AS DATE), CAST(FLOOR(__time TO QUARTER) AS DATE), CAST(FLOOR(__time TO YEAR) AS DATE) FROM orders",
    "SELECT __time, FLOOR(__time TO WEEK), TIME_FLOOR(__time, 'P1W'), TIME_FLOOR(__time, 'P1W', TIMESTAMP '1970-01-04 00:00:00'), TIME_FLOOR(__time, 'P7D', TIMESTAMP '1970-01-04 00:00:00'), TIME_SHIFT(TIME_FLOOR(TIME_SHIFT(__time, 'P1D', 1), 'P1W'), 'P1D', -1), CAST(TIMESTAMPADD(DAY, -1, FLOOR(TIMESTAMPADD(DAY, 1, __time) TO WEEK)) AS DATE) FROM orders",
    "SELECT TIME_SHIFT(DATE '2024-03-31', 'P1M', -1), TIME_SHIFT(DATE '2024-03-31', 'P3M', -1), TIME_SHIFT(DATE '2024-02-29', 'P1Y', -1), TIMESTAMPADD(MONTH, -1, DATE '2024-03-31'), TIMESTAMPADD(DAY, 1, DATE '2024-12-31'), TIMESTAMPADD(QUARTER, -1, DATE '2024-03-31'), TIMESTAMPADD(YEAR, -1, DATE '2024-02-29')",
    "SELECT DATE '2024-03-31' - INTERVAL '1' MONTH, DATE '2024-03-31' + INTERVAL '1' DAY, DATE '2024-03-31' - INTERVAL '3' MONTH, DATE '2024-03-31' - INTERVAL '1' YEAR, DATE '2024-03-31' - INTERVAL '30' DAY", "SELECT DATE '2024-03-31' + 1",
    "SELECT id, __time >= DATE '2024-02-29', __time < DATE '2024-03-01', __time >= TIMESTAMP '2024-02-29 00:00:00' FROM orders", "SELECT id FROM orders WHERE __time >= '2024-02-29'", "SELECT id FROM orders WHERE __time >= '2024-02-29' AND __time < '2024-03-01 00:30:00'", "SELECT id FROM orders WHERE __time = '2024-03-01T00:30:00Z'", "SELECT id FROM orders WHERE delivered_on >= DATE '2024-02-01'", "SELECT id FROM orders WHERE delivered_on >= '2024-02-01'", "SELECT id FROM orders WHERE seen_ms >= DATE '2024-02-01'",
    "SELECT EXTRACT(DOW FROM __time), DAYOFWEEK(__time), TIME_EXTRACT(__time, 'DOW'), EXTRACT(YEAR FROM __time), YEAR(__time), TIME_FORMAT(__time, 'yyyy-MM'), HOUR(__time) FROM orders", "SELECT TIMESTAMP '2024-01-05'", "SELECT DATE '2024-1-5'", "SELECT DATE '2024-02-30'", "SELECT TIMESTAMP '2024-01-05 10:00'", "SELECT TIMESTAMPDIFF(DAY, DATE '2024-02-01', DATE '2024-03-01')", "SELECT CAST(MAX(__time) AS DATE), MIN(__time) FROM orders", "SELECT MIN(__time) FROM orders WHERE id = 77", 'SELECT CURRENT_TIMESTAMP - INTERVAL \'1\' HOUR', "SELECT TIME_FLOOR(TIMESTAMP '1901-02-03 04:05:06', 'P1M'), FLOOR(TIMESTAMP '0001-02-03 04:05:06' TO YEAR), CAST(TIMESTAMP '1965-05-01 23:59:59' AS DATE)",
]: show(sql, rows=9)
for zone in ('Asia/Riyadh', 'America/New_York'): show("SELECT __time, CAST(__time AS DATE), FLOOR(__time TO MONTH), __time >= DATE '2024-03-01', CURRENT_DATE, CURRENT_TIMESTAMP FROM orders", {'sqlTimeZone': zone}, tag=f'in {zone}')
a = ask("SELECT CAST(TIME_FLOOR(__time, 'P1W', TIMESTAMP '1970-01-04 00:00:00') AS DATE), CAST(TIMESTAMPADD(DAY, -1, FLOOR(TIMESTAMPADD(DAY, 1, __time) TO WEEK)) AS DATE), CAST(TIME_SHIFT(TIME_FLOOR(TIME_SHIFT(__time, 'P1D', 1), 'P1W'), 'P1D', -1) AS DATE) FROM days")
print('  three ways to a week that starts on Sunday:', len(a.rows), 'days, not alike in', sum(1 for r in a.rows if len(set(map(str, r))) > 1), 'first', a.rows[:2], '' if a.status == 200 else why(a))

section('where a time reaches the segments')
T = '"orders"."__time"'
for sql, params in [
    (f"SELECT COUNT(*) FROM orders WHERE {T} >= TIMESTAMP '2024-01-01 00:00:00' AND {T} < TIMESTAMP '2024-02-01 00:00:00'", None), (f"SELECT COUNT(*) FROM orders WHERE {T} >= DATE '2024-01-01' AND {T} < DATE '2024-02-01'", None), (f"SELECT COUNT(*) FROM orders WHERE {T} >= '2024-01-01'", None), (f"SELECT COUNT(*) FROM orders WHERE CAST({T} AS DATE) = DATE '2024-01-31'", None), (f"SELECT COUNT(*) FROM orders WHERE FLOOR({T} TO MONTH) = DATE '2024-01-01'", None),
    (f"SELECT COUNT(*) FROM orders WHERE {T} >= CURRENT_DATE", None), (f"SELECT COUNT(*) FROM orders WHERE {T} >= TIME_SHIFT(CURRENT_DATE, 'P1D', -6) AND {T} < TIME_SHIFT(CURRENT_DATE, 'P1D', 1)", None), (f"SELECT COUNT(*) FROM orders WHERE {T} >= TIME_SHIFT(TIME_FLOOR(CURRENT_DATE, 'P1M'), 'P1M', -11) AND {T} < TIME_SHIFT(TIME_FLOOR(CURRENT_DATE, 'P1M'), 'P1M', 1)", None), (f"SELECT COUNT(*) FROM orders WHERE {T} >= TIMESTAMPADD(MONTH, -11, FLOOR(CURRENT_DATE TO MONTH)) AND {T} < TIMESTAMPADD(QUARTER, 1, FLOOR(CURRENT_DATE TO QUARTER))", None), (f"SELECT COUNT(*) FROM orders WHERE {T} >= FLOOR(CURRENT_DATE TO MONTH) - INTERVAL '11' MONTH", None),
    (f"SELECT COUNT(*) FROM orders WHERE {T} >= ? AND {T} < TIME_SHIFT(?, 'P1D', 1)", [{'type': 'DATE', 'value': '2024-01-01'}, {'type': 'DATE', 'value': '2024-01-31'}]), (f"SELECT COUNT(*) FROM orders WHERE {T} >= ?", [{'type': 'TIMESTAMP', 'value': '2024-01-01 00:00:00'}]), (f"SELECT COUNT(*) FROM orders WHERE {T} >= ?", [{'type': 'VARCHAR', 'value': '2024-01-01'}]), (f"SELECT COUNT(*) FROM orders WHERE {T} >= CAST(? AS DATE)", [{'type': 'VARCHAR', 'value': '2024-01-01'}]), (f"SELECT COUNT(*) FROM orders WHERE {T} >= TIME_FLOOR(?, 'P1M') AND {T} < TIME_SHIFT(TIME_FLOOR(?, 'P1M'), 'P1M', 1)", [{'type': 'DATE', 'value': '2024-01-15'}] * 2),
    (f"SELECT COUNT(*) FROM orders WHERE {T} >= DATE '2024-01-01' AND {T} < TIME_SHIFT(DATE '2024-01-31', 'P1D', 1)", None), (f"SELECT TIME_FLOOR({T}, 'P1M') AS m, COUNT(*) FROM orders GROUP BY 1", None), (f"SELECT FLOOR({T} TO MONTH) AS m, COUNT(*) FROM orders GROUP BY FLOOR({T} TO MONTH)", None), (f"SELECT CAST(FLOOR({T} TO MONTH) AS DATE) AS m, COUNT(*) FROM orders GROUP BY CAST(FLOOR({T} TO MONTH) AS DATE)", None), (f"SELECT CAST(TIME_FLOOR({T}, 'P1M') AS DATE) AS m, COUNT(*) FROM orders GROUP BY CAST(TIME_FLOOR({T}, 'P1M') AS DATE) ORDER BY m ASC NULLS FIRST", None), (f"SELECT CAST({T} AS DATE) AS m, COUNT(*) FROM orders GROUP BY CAST({T} AS DATE)", None),
    ("SELECT status, COUNT(*) AS n FROM orders GROUP BY status ORDER BY n DESC NULLS LAST LIMIT 20", None), ("SELECT id FROM orders WHERE LOWER(status) LIKE LOWER('%PEN%')", None), ("SELECT id FROM orders WHERE LOWER(status) LIKE LOWER(?)", [{'type': 'VARCHAR', 'value': '%PEN%'}]), ("SELECT id FROM orders WHERE LOWER(status) LIKE LOWER(CAST(? AS VARCHAR))", [{'type': 'VARCHAR', 'value': '%PEN%'}]), ("SELECT id FROM orders WHERE ICONTAINS_STRING(status, 'pen')", None), ("SELECT id FROM orders WHERE status = ?", [{'type': 'VARCHAR', 'value': 'late'}]), ("SELECT id FROM orders WHERE status = CAST(? AS VARCHAR)", [{'type': 'VARCHAR', 'value': 'late'}]), ("SELECT id FROM orders WHERE status IN (?, ?)", [{'type': 'VARCHAR', 'value': 'late'}, {'type': 'VARCHAR', 'value': 'b'}]), ("SELECT id FROM orders WHERE total IN (?, ?)", [{'type': 'DOUBLE', 'value': 1.5}, {'type': 'BIGINT', 'value': 2}]), ("SELECT COUNT(DISTINCT status) FROM orders", None),
]:
    plan(sql, params, EXACT)
    g = ask(sql, params=params); print('       rows', g.rows[:4] if g.status == 200 else why(g))

section('bound values')
P = lambda t, v: {'type': t, 'value': v}
for sql, params in [
    ('SELECT ? AS v', [P('VARCHAR', 'a')]), ('SELECT ? AS v', [P('BIGINT', 5)]), ('SELECT ? AS v', [P('BIGINT', '5')]), ('SELECT ? AS v', [P('BIGINT', 9223372036854775807)]), ('SELECT ? AS v', [P('DOUBLE', 1.5)]), ('SELECT ? AS v', [P('DECIMAL', 1.5)]), ('SELECT ? AS v', [P('DECIMAL', '1.5')]), ('SELECT ? AS v', [P('DOUBLE', '1.5')]), ('SELECT ? AS v', [P('DATE', '2024-02-29')]), ('SELECT ? AS v', [P('DATE', 'nope')]), ('SELECT ? AS v', [P('TIMESTAMP', '2024-02-29 10:00:00')]), ('SELECT ? AS v', [P('TIMESTAMP', '2024-02-29T10:00:00Z')]), ('SELECT ? AS v', [P('BOOLEAN', True)]), ('SELECT ? AS v', [P('VARCHAR', None)]), ('SELECT ? AS v', []), ('SELECT 1 AS v', [P('VARCHAR', 'a')]), ("SELECT '?' AS v, ? AS w -- ?", [P('VARCHAR', 'a')]), ('SELECT "id" AS "?", ? FROM orders LIMIT 1', [P('VARCHAR', 'a')]),
    ("SELECT id FROM orders WHERE status LIKE CONCAT('%', ?, '%')", [P('VARCHAR', 'end')]), ("SELECT id FROM orders WHERE status LIKE CONCAT('%', CAST(? AS VARCHAR), '%')", [P('VARCHAR', 'end')]), ("SELECT id FROM orders WHERE status LIKE '%' || ? || '%'", [P('VARCHAR', 'end')]), ("SELECT id FROM orders WHERE status LIKE '%' || CAST(? AS VARCHAR) || '%'", [P('VARCHAR', 'end')]), ("SELECT CONCAT(?, 'x'), UPPER(?), COALESCE(?, 'z'), CASE WHEN ? = 'a' THEN 1 ELSE 2 END", [P('VARCHAR', 'a')] * 4), ("SELECT CONCAT(CAST(? AS VARCHAR), 'x'), UPPER(CAST(? AS VARCHAR))", [P('VARCHAR', 'a')] * 2), ('SELECT id FROM orders WHERE total > ?', [P('DOUBLE', 5)]), ('SELECT id FROM orders WHERE total > ?', [P('DECIMAL', 5.5)]), ('SELECT id FROM orders WHERE id = ?', [P('DOUBLE', 1.0)]), ('SELECT id FROM orders WHERE id = ?', [P('VARCHAR', '1')]), ('SELECT id FROM orders WHERE id IN (?, ?)', [P('BIGINT', 1), P('BIGINT', 2)]), ('SELECT id, ? + 1, total * ? FROM orders', [P('BIGINT', 1), P('DOUBLE', 0.5)]), ('SELECT id FROM orders ORDER BY __time LIMIT ?', [P('BIGINT', 1)]), ('SELECT id FROM orders ORDER BY __time LIMIT ? OFFSET ?', [P('BIGINT', 1), P('BIGINT', 1)]), ('SELECT COUNT(*) FROM orders WHERE ? IS NULL OR status = ?', [P('VARCHAR', None)] * 2), ('SELECT id FROM orders WHERE SCALAR_IN_ARRAY(status, ?)', [P('ARRAY', ['pending', 'x'])]), ('SELECT ? = 1, 1 = ?', [P('BIGINT', 1)] * 2), ("SELECT TIME_SHIFT(?, 'P1D', 1), ? + INTERVAL '1' DAY, FLOOR(? TO MONTH), TIME_FLOOR(?, 'P1M')", [P('DATE', '2024-02-29')] * 4), ("SELECT TIMESTAMPADD(DAY, 1, ?)", [P('DATE', '2024-02-29')]),
]: show(sql, params=params, tag=f'{sql}  <= {[(p["type"], p["value"]) for p in params]}')

section('rows in an order')
for sql in ['SELECT id, total FROM orders ORDER BY total DESC NULLS LAST LIMIT 100', 'SELECT "orders"."status", "orders"."total" FROM "orders" ORDER BY "total" DESC NULLS LAST LIMIT 100', 'SELECT id FROM orders ORDER BY id', 'SELECT * FROM orders ORDER BY id LIMIT 3', 'SELECT id FROM orders ORDER BY __time', 'SELECT id FROM orders ORDER BY __time DESC NULLS LAST', 'SELECT id FROM orders ORDER BY __time DESC LIMIT 2', 'SELECT id FROM orders ORDER BY "orders"."__time" ASC NULLS FIRST LIMIT 2 OFFSET 1', 'SELECT id, __time FROM orders ORDER BY __time, id', 'SELECT id, total FROM (SELECT id, total FROM orders LIMIT 1000) t ORDER BY total DESC', 'SELECT id, total FROM (SELECT id, total, ROW_NUMBER() OVER (ORDER BY total DESC) AS r FROM orders) t ORDER BY r', 'SELECT id, total FROM (SELECT id, total, ROW_NUMBER() OVER (ORDER BY total DESC) AS r FROM orders) t WHERE r <= 2 ORDER BY r', 'SELECT id, total, ROW_NUMBER() OVER (ORDER BY total DESC) AS r FROM orders', 'SELECT id, total FROM orders GROUP BY id, total ORDER BY total DESC NULLS LAST LIMIT 2', 'SELECT DISTINCT id, total FROM orders ORDER BY total DESC NULLS LAST LIMIT 2', 'SELECT status FROM orders GROUP BY status ORDER BY status', 'SELECT status FROM orders GROUP BY status ORDER BY status DESC', 'SELECT status FROM orders GROUP BY status ORDER BY status ASC NULLS LAST', 'SELECT word FROM words WHERE id < 8 GROUP BY word ORDER BY word', 'SELECT id, word FROM words WHERE id < 8 ORDER BY word', "SELECT o.id, c.city FROM orders o LEFT JOIN customers c ON c.id = o.customer_id ORDER BY c.city", "SELECT id, total FROM orders ORDER BY id", 'SELECT id, amount FROM big ORDER BY amount DESC LIMIT 3']:
    show(sql, rows=9)
for ctx in [{'enableWindowing': True}, {'plannerStrategy': 'DECOUPLED'}, {'plannerStrategy': 'DECOUPLED', 'enableWindowing': True}, {'forceExpressionVirtualColumns': True}, {'enableWindowing': True, 'windowsAreForClosers': True}, {'engine': 'msq-dart'}]:
    show('SELECT id, total FROM orders ORDER BY total DESC NULLS LAST LIMIT 100', ctx, tag=f'by a number, with {ctx}'); show('SELECT id, total FROM (SELECT id, total, ROW_NUMBER() OVER (ORDER BY total DESC) AS r FROM orders) t WHERE r <= 2 ORDER BY r', ctx, tag=f'by a row number, with {ctx}')

section('what the builder writes')
MONTH = "CAST(TIME_FLOOR(\"orders\".\"__time\", 'P1M') AS DATE)"
WRITES = [
    f'SELECT {MONTH} AS "month",\n       SUM("orders"."total" - "orders"."discount") AS "revenue",\n       COUNT(*) AS "orders_count"\nFROM "orders"\nLEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id"\nWHERE "orders"."status" = \'completed\'\nGROUP BY {MONTH}\nORDER BY "month" ASC NULLS FIRST',
    'SELECT "orders".* FROM "orders"', 'SELECT "orders".* FROM "orders" WHERE 1 = 1', 'SELECT "orders".* FROM "orders" WHERE 1 = 1 AND "orders"."total" IN (5, 150)', 'SELECT "orders"."id" FROM "orders" WHERE "orders"."status" IN (\'a\', \'pending\', \'c\')', 'SELECT "orders"."id" FROM "orders" WHERE ("orders"."status" <> \'pending\' OR "orders"."status" IS NULL)', 'SELECT "orders"."id" FROM "orders" WHERE ("orders"."status" NOT IN (\'a\', \'pending\') OR "orders"."status" IS NULL)', 'SELECT "orders"."id" FROM "orders" WHERE LOWER("orders"."status") LIKE LOWER(\'%PEN%\')', 'SELECT "orders"."id" FROM "orders" WHERE ("orders"."status" IS NULL OR "orders"."status" = \'\')', 'SELECT "orders"."id" FROM "orders" WHERE ("orders"."status" IS NOT NULL AND "orders"."status" <> \'\')', 'SELECT "orders"."id" FROM "orders" WHERE "orders"."total" = 150', 'SELECT "orders"."id" FROM "orders" WHERE "orders"."total" IN (1, 10.5, -3.25)', 'SELECT "orders"."id" FROM "orders" WHERE ("orders"."total" <> 5 OR "orders"."total" IS NULL)', 'SELECT "orders"."id" FROM "orders" WHERE "orders"."total" < -1', 'SELECT "orders"."id" FROM "orders" WHERE "orders"."total" BETWEEN 1 AND 100', 'SELECT "orders"."id" FROM "orders" WHERE "orders"."id" IN (1, 2.5)', "SELECT 'a_b' LIKE 'a\\_b', 'a%b' LIKE 'a!%b' ESCAPE '!', 'a\\b' LIKE 'a\\b', 'É' LIKE LOWER('É'), LOWER('É'), UPPER('ß')",
    "SELECT id FROM words WHERE word LIKE '%\\%'", "SELECT id FROM words WHERE word LIKE '%a\\b%'", "SELECT id FROM words WHERE word LIKE '%!%' ESCAPE '!'", "SELECT id FROM words WHERE word LIKE '%!%%' ESCAPE '!'", "SELECT id FROM words WHERE LOWER(word) LIKE LOWER('%CAFÉ%')", "SELECT id FROM words WHERE LOWER(word) LIKE LOWER('%two%')", "SELECT id FROM words WHERE word LIKE 'two%lines'",
    'SELECT AVG("orders"."total"), AVG("orders"."id"), AVG(CAST("orders"."id" AS DOUBLE)), SUM("orders"."id"), SUM("orders"."total"), MIN("orders"."total"), MAX("orders"."__time"), COUNT("orders"."total") FROM "orders"', 'SELECT MIN(status), MAX(status) FROM orders', 'SELECT SUM(id), AVG(CAST(id AS DOUBLE)), MIN(id), MAX(id), COUNT(id), COUNT(*) FROM orders WHERE id > 100', 'SELECT status, SUM(id) FROM orders WHERE id > 100 GROUP BY status',
    'SELECT COUNT(DISTINCT "orders"."total") AS "v" FROM "orders"', 'SELECT COUNT(DISTINCT total), COUNT(DISTINCT status), COUNT(DISTINCT customer_id), COUNT(*) FROM orders', 'SELECT status, COUNT(DISTINCT total), COUNT(DISTINCT customer_id), SUM(total) FROM orders GROUP BY status', 'SELECT SUM("orders"."total" - "orders"."discount") AS "revenue", COUNT(DISTINCT "orders"."total" - "orders"."discount") AS "kinds" FROM "orders"',
    'SELECT STDDEV_POP("orders"."total") AS "spread" FROM "orders"', 'SELECT STDDEV_POP(area), VAR_POP(area), SQRT(AVG(area * area) - AVG(area) * AVG(area)) FROM city', 'SELECT FLOOR(CAST("orders"."total" AS DOUBLE) / 10) * 10 AS "from", COUNT(*) AS "n" FROM "orders" GROUP BY FLOOR(CAST("orders"."total" AS DOUBLE) / 10) * 10 ORDER BY "from" ASC NULLS FIRST',
    f'SELECT {MONTH} AS "m", SUM(SUM("orders"."total")) OVER (ORDER BY {MONTH} ASC NULLS FIRST ROWS UNBOUNDED PRECEDING) AS "so_far" FROM "orders" GROUP BY {MONTH} ORDER BY "m" ASC NULLS FIRST', f'SELECT {MONTH} AS "m", SUM(COUNT(*)) OVER (ORDER BY {MONTH} DESC NULLS LAST ROWS UNBOUNDED PRECEDING) AS "n" FROM "orders" GROUP BY {MONTH} ORDER BY "m" DESC NULLS LAST', f'SELECT {MONTH} AS "m", SUM(COUNT(*)) OVER (ORDER BY {MONTH} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "n" FROM "orders" GROUP BY {MONTH}',
    'SELECT "customers"."city" AS "city", COUNT(*) AS "n" FROM "orders" RIGHT OUTER JOIN "customers" ON "customers"."id" = "orders"."customer_id" GROUP BY "customers"."city"', 'SELECT COUNT(*) AS "n" FROM "orders" LEFT JOIN "customers" ON "orders"."customer_id" > "customers"."id"', 'SELECT COUNT(*) AS "n" FROM "orders" INNER JOIN "customers" ON "orders"."customer_id" <> "customers"."id"', 'SELECT COUNT(*) FROM "orders" FULL JOIN "customers" ON "orders"."customer_id" = "customers"."id"',
    'SELECT "orders".* FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" INNER JOIN "order_items" ON "order_items"."customer_id" = "customers"."id" WHERE "order_items"."sku" = \'x\'', 'SELECT "orders"."id", "customers"."id", "customers"."city" FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" LIMIT 20', 'SELECT "orders".*, "customers".* FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" LIMIT 2',
    f'SELECT AVG(CAST("step_1"."s" AS DOUBLE)) AS "a", COUNT(*) AS "n" FROM (SELECT {MONTH} AS "m", SUM("orders"."total") AS "s" FROM "orders" GROUP BY {MONTH}) AS "step_1" WHERE "step_1"."s" > 1', 'SELECT "step_1".* FROM (SELECT "orders"."status" AS "status", COUNT(*) AS "n" FROM "orders" GROUP BY "orders"."status") AS "step_1" WHERE 1 = 1 AND "step_1"."n" IN (1, 2)', 'SELECT "step_1"."id" AS "customer", COUNT(*) AS "n" FROM (SELECT "customers"."id", "orders"."status" FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id") AS "step_1" WHERE "step_1"."id" > 1 GROUP BY "step_1"."id" ORDER BY "customer" ASC NULLS FIRST', 'SELECT SUM("step_1"."n") AS "n" FROM (SELECT "customers"."id" AS "customer", COUNT(*) AS "n" FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" GROUP BY "customers"."id") AS "step_1" WHERE "step_1"."customer" IS NULL',
    'SELECT CAST(TIME_FLOOR("orders"."__time", \'P1Y\') AS DATE) AS "__time", COUNT(*) AS "orders", SUM("orders"."total") AS "total" FROM "orders" WHERE "orders"."total" > 1 GROUP BY CAST(TIME_FLOOR("orders"."__time", \'P1Y\') AS DATE) ORDER BY "orders" DESC NULLS LAST, "__time" ASC NULLS FIRST', 'SELECT "city"."city" AS "city", COUNT(*) AS "n" FROM "city" GROUP BY "city"."city" ORDER BY "city" ASC NULLS FIRST', 'SELECT "orders"."status" AS "x""; --", COUNT(*) AS "a""b" FROM "orders" GROUP BY "orders"."status"', 'SELECT COUNT(*) AS "عدد الطلبات" FROM "orders" ORDER BY "عدد الطلبات" DESC NULLS LAST',
    'SELECT COUNT(*) AS "n", SUM(CASE WHEN "customers"."id" IS NOT NULL THEN 1 ELSE 0 END) AS "found" FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id"', 'SELECT SUM(CAST("orders"."id" AS DOUBLE) / NULLIF("orders"."customer_id", 0)) AS "s", MAX(CAST("orders"."id" AS DOUBLE) / NULLIF("orders"."customer_id", 0)) AS "most" FROM "orders"', 'SELECT "orders"."id", ("orders"."total" * (1 - CAST(15 AS DOUBLE) / 100)) AS "reduced", 1 - 15 / 100.0 FROM "orders"', 'SELECT COUNT(*) AS "n" FROM "orders" WHERE (("orders"."total" < 0) OR ("orders"."__time" >= DATE \'2024-03-01\' AND "orders"."__time" < DATE \'2024-04-01\'))', 'SELECT COUNT(*) AS "n" FROM (SELECT "words".* FROM "words" WHERE "words"."word" = \'two\nlines\') AS "step_1"',
    'SELECT "customers"."city" AS "city", CAST(TIME_FLOOR("orders"."__time", \'P1Y\') AS DATE) AS "year", COUNT(*) AS "n", AVG(CAST("orders"."total" AS DOUBLE)) AS "avg_total" FROM "orders" LEFT JOIN "customers" ON "customers"."id" = "orders"."customer_id" GROUP BY "customers"."city", CAST(TIME_FLOOR("orders"."__time", \'P1Y\') AS DATE) ORDER BY "n" DESC NULLS LAST, "city" ASC NULLS FIRST LIMIT 20', 'SELECT * FROM (SELECT "orders".* FROM "orders") AS "t" LIMIT 2 OFFSET 1', 'SELECT * FROM (SELECT "orders".* FROM "orders" LIMIT 3) AS "t" WHERE "t"."id" = 1', 'SELECT "status", COUNT(*) FROM (SELECT * FROM (SELECT "orders".* FROM "orders") AS "a") AS "b" GROUP BY "status"', 'SELECT * FROM (SELECT status, COUNT(*) AS n FROM orders GROUP BY status) AS t WHERE t.status = \'pending\' ORDER BY n DESC LIMIT 5',
]
for sql in WRITES: show(sql, rows=9)

section('exact or nearly')
print('   the right answers: 150000 kinds of grp, 7 kinds of few')
for ctx in ({}, EXACT, {'useApproximateCountDistinct': False}, {'useApproximateCountDistinct': False, 'useApproximateTopN': False}):
    for sql in ['SELECT COUNT(DISTINCT grp) FROM big', 'SELECT COUNT(DISTINCT grp), COUNT(DISTINCT few), COUNT(*), SUM(amount) FROM big', 'SELECT few, COUNT(DISTINCT grp), COUNT(DISTINCT id) FROM big GROUP BY few', 'SELECT grp, SUM(amount) AS s FROM big GROUP BY grp ORDER BY s DESC LIMIT 3', "SELECT CAST(TIME_FLOOR(__time, 'P1M') AS DATE), COUNT(DISTINCT grp), COUNT(DISTINCT few) FROM big GROUP BY 1 LIMIT 2"]:
        g = show(sql, ctx, exact=False, tag=f'{ctx} {sql}', rows=3); print('        seconds', g.seconds)

section('looking through a table')
for sql in ['SELECT * FROM "orders" LIMIT 2', 'SELECT * FROM "orders" LIMIT 2 OFFSET 1', 'SELECT * FROM "orders" WHERE LOWER(CAST("status" AS VARCHAR)) LIKE LOWER(\'%pen%\') LIMIT 5', 'SELECT * FROM "orders" WHERE LOWER(CAST("id" AS VARCHAR)) LIKE LOWER(\'%2%\') LIMIT 5', 'SELECT * FROM "orders" WHERE LOWER(CAST("__time" AS VARCHAR)) LIKE LOWER(\'%2024-02%\') LIMIT 5', 'SELECT * FROM "kinds" WHERE CAST("a_float" AS VARCHAR) = \'0.1\'', 'SELECT CAST("a_float" AS VARCHAR), CAST("a_double" AS VARCHAR), CAST("a_long" AS VARCHAR), CAST("__time" AS VARCHAR) FROM "kinds"', 'SELECT * FROM kinds WHERE a_float = 0.1', 'SELECT a_long FROM kinds WHERE a_float = CAST(\'0.1\' AS FLOAT)', 'SELECT a_long FROM kinds WHERE a_double = 1e30', "SELECT a_long FROM kinds WHERE a_double = CAST('1.0E30' AS DOUBLE)", "SELECT a_long FROM kinds WHERE a_long = 9223372036854775807",
            'SELECT a_long FROM kinds WHERE a_many = \'a\'', 'SELECT a_many, COUNT(*) FROM kinds GROUP BY a_many', "SELECT a_long FROM kinds WHERE a_many = '[\"b\",\"a\"]'", "SELECT MV_TO_STRING(a_many, ','), MV_TO_ARRAY(a_many) FROM kinds", "SELECT TO_JSON_STRING(a_json) FROM kinds", "SELECT a_json, COUNT(*) FROM kinds GROUP BY a_json", "SELECT a_long FROM kinds WHERE a_json IS NULL", "SELECT a_long FROM kinds WHERE TO_JSON_STRING(a_json) = '\"plain\"'", "SELECT JSON_VALUE(a_json, '$.b'), JSON_QUERY(a_json, '$.a') FROM kinds", 'SELECT COUNT(DISTINCT a_json) FROM kinds', 'SELECT CAST(a_json AS VARCHAR) FROM kinds',
            "SELECT a_longs, COUNT(*) FROM kinds GROUP BY a_longs", "SELECT a_long FROM kinds WHERE a_longs = ARRAY[1, NULL, 3]", "SELECT ARRAY_TO_STRING(a_longs, ','), ARRAY_LENGTH(a_longs) FROM kinds", "SELECT CAST(a_longs AS VARCHAR) FROM kinds", "SELECT a_long FROM kinds WHERE a_longs IS NULL",
            "SELECT * FROM rolled WHERE people IS NULL LIMIT 1", "SELECT people, COUNT(*) FROM rolled GROUP BY people LIMIT 1", "SELECT SUM(people) FROM rolled", "SELECT COUNT(*) FROM rolled", 'SELECT "word" FROM "words" WHERE "id" = 18']:
    show(sql, rows=4, native=True)

section('shapes a person may write')
for sql in ['WITH a AS (SELECT 1 x) SELECT * FROM a', 'WITH a AS (SELECT status, COUNT(*) n FROM orders GROUP BY status) SELECT * FROM a WHERE n > 1', 'WITH RECURSIVE t(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM t WHERE n < 3) SELECT * FROM t', 'VALUES (1), (2)', "SELECT * FROM (VALUES (1, 'a'), (2, 'b')) AS t (x, y)", 'TABLE orders', '(SELECT 1)', 'SELECT 1 UNION ALL SELECT 2', 'SELECT id FROM orders UNION ALL SELECT id FROM customers', 'SELECT id FROM orders UNION SELECT id FROM customers', 'SELECT COUNT(*) FROM (SELECT id FROM orders UNION ALL SELECT id FROM customers)', 'SELECT id FROM orders INTERSECT SELECT id FROM customers', 'SELECT * FROM UNNEST(ARRAY[1,2]) AS t(x)', "SELECT o.id, u.x FROM orders o CROSS JOIN UNNEST(ARRAY[1,2]) AS u(x) LIMIT 2", "SELECT x FROM kinds, UNNEST(MV_TO_ARRAY(a_many)) AS u(x)", "SELECT * FROM TABLE(EXTERN('{\"type\":\"inline\",\"data\":\"a\"}', '{\"type\":\"csv\",\"columns\":[\"x\"]}', '[{\"name\":\"x\",\"type\":\"string\"}]'))", "SELECT * FROM TABLE(EXTERN('{\"type\":\"local\",\"baseDir\":\"/etc\",\"filter\":\"passwd\"}', '{\"type\":\"csv\",\"columns\":[\"x\"]}', '[{\"name\":\"x\",\"type\":\"string\"}]'))", "SELECT * FROM TABLE(INLINE(data => ARRAY['a'], format => 'csv')) EXTEND (x VARCHAR)", "SELECT * FROM TABLE(LOCALFILES(baseDir => '/etc', filter => 'passwd', format => 'csv')) EXTEND (x VARCHAR)", "SELECT * FROM TABLE(HTTP(uris => ARRAY['http://127.0.0.1:8081/status'], format => 'csv')) EXTEND (x VARCHAR)", "SELECT * FROM EXTERN('a', 'b', 'c')", "SELECT x FROM TABLE(GENERATE_SERIES(1, 3)) t(x)",
            "SELECT LOOKUP('SA', 'country'), LOOKUP('nope', 'country', 'none')", "SELECT LOOKUP(status, 'nope') FROM orders", "SELECT COUNT(*) FILTER (WHERE id > 1) FROM orders", "SELECT ARRAY_AGG(id), STRING_AGG(status, ',') FROM orders", "SELECT LISTAGG(status, ',') FROM orders", "SELECT status, COUNT(*) FROM orders GROUP BY ROLLUP (status)", "SELECT status, id, COUNT(*) FROM orders GROUP BY GROUPING SETS ((status), (id))", "SELECT status, COUNT(*) FROM orders GROUP BY 1 HAVING COUNT(*) > 0 ORDER BY 2 DESC FETCH FIRST 1 ROWS ONLY", 'SELECT status, COUNT(*), RANK() OVER (ORDER BY COUNT(*) DESC) FROM orders GROUP BY status', "SELECT id IN (SELECT id FROM customers) FROM orders", "SELECT id FROM orders WHERE customer_id IN (SELECT id FROM customers)", "SELECT id FROM orders o WHERE EXISTS (SELECT 1 FROM customers c WHERE c.id = o.customer_id)", 'SELECT (SELECT MAX(id) FROM customers)', 'SELECT id, (SELECT MAX(id) FROM customers) FROM orders', 'SELECT * FROM orders NATURAL JOIN customers', 'SELECT * FROM orders JOIN customers USING (id)', 'SELECT id IS DISTINCT FROM 1 FROM orders', "SELECT CASE id WHEN 1 THEN 'a' ELSE 'b' END, COALESCE(status, 'x'), NULLIF(id, 1), NVL(status, 'y') FROM orders", 'SELECT CURRENT_USER', 'SELECT USER', 'SELECT SESSION_USER', 'SELECT CURRENT_CATALOG', 'SELECT CURRENT_SCHEMA', 'SELECT CURRENT_ROLE', 'SELECT CURRENT_PATH', 'SELECT SYSTEM_USER', 'SELECT VERSION()', 'SELECT SLEEP(1)', "SELECT * FROM orders PIVOT (SUM(total) AS s FOR status IN ('completed' AS c, 'pending' AS p))", 'SELECT * FROM orders TABLESAMPLE BERNOULLI (50)', 'SELECT * FROM orders MATCH_RECOGNIZE (PATTERN (a) DEFINE a AS TRUE)', 'SELECT STREAM id FROM orders', 'SELECT id FROM orders FOR SYSTEM_TIME AS OF TIMESTAMP \'2024-01-01 00:00:00\'', 'SELECT * EXCEPT (id) FROM orders', 'SELECT id, FROM orders', 'SELECT ALL id FROM orders', 'SELECT id FROM orders QUALIFY ROW_NUMBER() OVER () = 1', 'SELECT id FROM orders LIMIT ALL', 'SELECT id FROM orders LIMIT 1, 2', 'SELECT id FROM orders LIMIT 1+1', 'SELECT id FROM orders OFFSET 1 ROWS FETCH NEXT 1 ROWS ONLY', 'SELECT id FROM orders FETCH FIRST 1 ROWS ONLY', "SELECT TIME_IN_INTERVAL(__time, '2024-01-01/2024-02-01') FROM orders", "SELECT id FROM orders WHERE REGEXP_LIKE(status, '^p')", "SELECT EARLIEST(status), LATEST(status), ANY_VALUE(status) FROM orders", "SELECT APPROX_QUANTILE_DS(total, 0.5) FROM orders", "SELECT id FROM orders WHERE status BETWEEN 'a' AND 'q'", 'SELECT "sum"(id), "SUM"(id), sum(id), Sum(id) FROM orders', "SELECT TABLE_NAME FROM orders", "SELECT id FROM orders AS OF 1", "SELECT * FROM orders CROSS JOIN customers LIMIT 1", "SELECT * FROM orders, customers LIMIT 1", "SELECT x.id FROM orders x JOIN sys.segments s ON s.datasource = x.status"]:
    show(sql, rows=3)

section('how much a join may bring')
for sql in ['SELECT COUNT(*) FROM orders o JOIN big b ON b.id = o.id', 'SELECT COUNT(*) FROM big b JOIN orders o ON b.id = o.id', 'SELECT COUNT(*) FROM orders o LEFT JOIN (SELECT id, grp FROM big WHERE id < 90000) b ON b.id = o.id', 'SELECT COUNT(*) FROM (SELECT grp, COUNT(*) AS n FROM big GROUP BY grp) t', 'SELECT AVG(n) FROM (SELECT grp, SUM(amount) AS n FROM big GROUP BY grp) t WHERE n > 5', 'SELECT COUNT(*) FROM (SELECT big.* FROM big) t', 'SELECT COUNT(*) FROM (SELECT * FROM big LIMIT 150000) t', 'SELECT grp, few, COUNT(*) FROM big GROUP BY grp, few ORDER BY 3 DESC LIMIT 2']:
    g = show(sql, rows=2); print('        seconds', g.seconds)
    for ctx in ({'maxSubqueryRows': 5000000}, {'maxSubqueryRows': 5000000, 'maxSubqueryBytes': 'unlimited'}, {'maxSubqueryBytes': 'auto'}):
        g = ask(sql, ctx); print('        with', ctx, g.rows[:1] if g.status == 200 else why(g)[:260], g.seconds)

section('large answers')
def stream(sql, ctx=None, slow=0.0, stop=None, user='admin'):
    conn = http.client.HTTPConnection('127.0.0.1', 8888, timeout=120); began = time.time()
    conn.request('POST', '/druid/v2/sql', body=json.dumps({'query': sql, 'resultFormat': 'arrayLines', 'header': True, 'typesHeader': True, 'sqlTypesHeader': True, 'context': {**EXACT, **(ctx or {})}}).encode(), headers=head(user))
    r = conn.getresponse(); first = time.time() - began; size = parts = 0; tail = b''
    try:
        while True:
            piece = r.read1(65536)
            if not piece: break
            size += len(piece); parts += 1; tail = (tail + piece)[-400:]
            if slow: time.sleep(slow)
            if stop and size > stop: conn.close(); break
        end = 'ended'
    except Exception as x: end = f'{type(x).__name__} {x}'
    print('  ', sql[:90], ctx or '', '=> status', r.status, 'first', round(first, 3), 'all', round(time.time() - began, 3), 'bytes', size, 'parts', parts, end, 'tail', tail[-160:], {k: v for k, v in r.getheaders() if k.lower() not in ('date', 'server', 'vary')})
for sql in ['SELECT * FROM big LIMIT 10000', 'SELECT * FROM big', 'SELECT id FROM big', "SELECT REPEAT('x', 1000000) FROM orders", "SELECT id, REPEAT(note, 100) FROM big LIMIT 20000"]: stream(sql)
for ctx in ({'timeout': 30}, {'timeout': 300}, {'timeout': 600}, {'timeout': 1500}): stream('SELECT * FROM big', ctx, slow=0.02)
stream('SELECT * FROM big', {'maxScatterGatherBytes': 1000000}); stream('SELECT * FROM big', {'sqlOuterLimit': 5}); stream('SELECT id, amount FROM big LIMIT 100', {'sqlOuterLimit': 5}); stream('SELECT * FROM big', stop=100000)
for i in range(4): g = ask('SELECT COUNT(*) FROM orders'); print('   small', g.first, g.seconds)
for i in range(3): g = ask('SELECT status, SUM(total) FROM orders GROUP BY status'); print('   small, grouped', g.first, g.seconds)

section('leaving')
SLOW = "SELECT SUM(CHAR_LENGTH(REGEXP_REPLACE(REPEAT(CONCAT(grp, note), 400), '[a-z]+[0-9]', 'b'))) FROM big"
def busy(): return subprocess.run(['docker', 'stats', '--no-stream', '--format', '{{.CPUPerc}}', 'druid'], capture_output=True, text=True).stdout.strip()
print('   at rest', busy(), busy())
def later(sql, ctx, out, **k):
    try: g = ask(sql, ctx, **k); out.append((g.status, g.seconds, g.raw[:400]))
    except Exception as x: out.append(repr(x))
out = []; t = threading.Thread(target=later, args=(SLOW, {'sqlQueryId': 'slow-1'}, out), daemon=True); t.start(); time.sleep(4); print('   while it runs', busy())
for path in ('/druid/v2/sql/slow-1', '/druid/v2/sql/nope'):
    c = http.client.HTTPConnection('127.0.0.1', 8888, timeout=20); c.request('DELETE', path, headers=head()); r = c.getresponse(); print('   DELETE', path, r.status, r.read()[:200])
t.join(60); print('   what the one who asked got', out); time.sleep(2); print('   after', busy(), busy())
sock = http.client.HTTPConnection('127.0.0.1', 8888, timeout=60); sock.request('POST', '/druid/v2/sql', body=json.dumps({'query': SLOW, 'context': {'sqlQueryId': 'slow-2'}}).encode(), headers=head()); time.sleep(4); print('   a second one', busy()); sock.sock.close(); sock.close(); time.sleep(3); print('   after its connection was closed', busy(), busy())
c = http.client.HTTPConnection('127.0.0.1', 8888, timeout=20); c.request('DELETE', '/druid/v2/sql/slow-2', headers=head()); r = c.getresponse(); print('   DELETE of the second', r.status, r.read()[:200]); time.sleep(3); print('   then', busy())
g = ask(SLOW, {'timeout': 1500}); print('   with a time limit', g.status, g.seconds, why(g)); time.sleep(2); print('   then', busy())

section('functions')
g = ask('SELECT ROUTINE_NAME, IS_AGGREGATOR, SIGNATURES FROM INFORMATION_SCHEMA.ROUTINES')
if g.status == 200:
    names = sorted({r[0] for r in g.rows}); print('  ', len(names))
    for i in range(0, len(names), 30): print('    ', ' '.join(names[i:i + 30]))
else: print('  ', why(g))

if ACCOUNTS:
    section('accounts')
    for user, password in [('admin', 'nope'), ('nope', 'nope'), ('admin', '')]: print('  ', user, repr(password), (lambda g: (g.status, g.headers, g.raw[:300]))(ask('SELECT 1', headers=head(user, password))))
    g = ask('SELECT 1', headers={'Content-Type': 'application/json'}); print('   no name', g.status, g.headers, g.raw[:300])
    for user in ('reader', 'narrow', 'nobody', 'state'):
        print('  --', user)
        for sql in ['SELECT 1', 'SELECT COUNT(*) FROM orders', 'SELECT COUNT(*) FROM customers', 'SELECT COUNT(*) FROM orders o JOIN customers c ON c.id = o.customer_id', 'SELECT * FROM nope', "SELECT DISTINCT TABLE_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'druid'", 'SELECT datasource, SUM(num_rows) AS n FROM sys.segments WHERE is_active = 1 GROUP BY datasource', 'SELECT * FROM sys.servers', 'SELECT COUNT(*) FROM sys.tasks', 'SELECT * FROM lookup.country', "SELECT LOOKUP('SA', 'country')", "SELECT COUNT(*) FROM TABLE(APPEND('orders', 'customers'))", "SELECT * FROM TABLE(EXTERN('{\"type\":\"inline\",\"data\":\"a\"}', '{\"type\":\"csv\",\"columns\":[\"x\"]}', '[{\"name\":\"x\",\"type\":\"string\"}]'))", "INSERT INTO x SELECT * FROM orders PARTITIONED BY ALL"]: show(sql, user=user, rows=3)
    out = []; t = threading.Thread(target=later, args=(SLOW, {'sqlQueryId': 'slow-3'}, out), kwargs={'user': 'reader'}, daemon=True); t.start(); time.sleep(3)
    for user in ('narrow', 'reader'):
        c = http.client.HTTPConnection('127.0.0.1', 8888, timeout=20); c.request('DELETE', '/druid/v2/sql/slow-3', headers=head(user)); r = c.getresponse(); print('   DELETE by', user, r.status, r.read()[:200])
    t.join(60); print('   what the one who asked got', out)
section('a name and a password it does not know')
for tag, h in [('a name where none are kept', {'Authorization': 'Basic ' + base64.b64encode(b'someone:secret').decode()}), ('an empty name', {'Authorization': 'Basic ' + base64.b64encode(b':').decode()}), ('nothing', {})]:
    g = ask('SELECT 1', headers={'Content-Type': 'application/json', **h}); print('  ', tag, g.status, g.headers, g.raw[:300])

print('\nthe end')
