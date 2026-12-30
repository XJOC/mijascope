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


