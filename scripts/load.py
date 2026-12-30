"""Waits for the small Druid, gives its accounts their rights, and loads the tables."""
import base64, glob, json, sys, time, urllib.error, urllib.parse, urllib.request

VERSION, ACCOUNTS = sys.argv[1], sys.argv[2] == 'accounts'
AUTH = {'Authorization': 'Basic ' + base64.b64encode(b'admin:admin').decode()} if ACCOUNTS else {}


def call(method, url, body=None, headers=None):
    data = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, method=method, headers={'Content-Type': 'application/json', **AUTH, **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=60) as answer: return answer.status, answer.read()
    except urllib.error.HTTPError as error: return error.code, error.read()
    except Exception as error: return 0, str(error).encode()


began = time.time()
for name, port in [('coordinator', 8081), ('broker', 8082), ('router', 8888)]:
    while True:
        status, body = call('GET', f'http://127.0.0.1:{port}/status/health')
        if status == 200 and body.strip() == b'true': break
        if time.time() - began > 300: sys.exit(f'{name} did not start: {status} {body[:300]}')
        time.sleep(1)
    print(f'{name} is up after {time.time() - began:.0f} s', flush=True)
while True:
    status, body = call('GET', 'http://127.0.0.1:8888/druid/indexer/v1/workers')
    if status == 200 and json.loads(body or b'[]'): break
    if time.time() - began > 400: sys.exit(f'no worker: {status} {body[:300]}')
    time.sleep(1)
print(f'a worker is there after {time.time() - began:.0f} s', body[:300], flush=True)

if ACCOUNTS:
    login, rights = ('http://127.0.0.1:8081/druid-ext/basic-security/' + p for p in ('authentication/db/basic/', 'authorization/db/basic/'))
    for user, permissions in {
        'reader': [('DATASOURCE', '.*', 'READ')], 'narrow': [('DATASOURCE', 'orders', 'READ')], 'nobody': [],
        'state': [('DATASOURCE', '.*', 'READ'), ('STATE', 'STATE', 'READ')],
    }.items():
        steps = [call('POST', login + f'users/{user}'), call('POST', login + f'users/{user}/credentials', {'password': user}), call('POST', rights + f'users/{user}'),
                 call('POST', rights + f'roles/{user}'), call('POST', rights + f'users/{user}/roles/{user}'),
                 call('POST', rights + f'roles/{user}/permissions', [{'resource': {'type': t, 'name': n}, 'action': a} for t, n, a in permissions])]
        print('account', user, [s for s, _ in steps], [b[:100] for s, b in steps if s != 200])

print('lookups', call('POST', 'http://127.0.0.1:8081/druid/coordinator/v1/lookups/config', {}))
print('lookup', call('POST', 'http://127.0.0.1:8081/druid/coordinator/v1/lookups/config', {'__default': {'country': {'version': 'v1', 'lookupExtractorFactory': {'type': 'map', 'map': {'SA': 'Saudi Arabia', 'EG': 'Egypt'}}}}}))

tasks = {}
for file in sorted(glob.glob('data/*.spec')):
    status, body = call('POST', 'http://127.0.0.1:8888/druid/indexer/v1/task', open(file, 'rb').read())
    print(file, status, body[:200], flush=True)
    if status == 200: tasks[json.loads(body)['task']] = file
while tasks:
    time.sleep(1)
    for task, file in list(tasks.items()):
        address = 'http://127.0.0.1:8888/druid/indexer/v1/task/' + urllib.parse.quote(task, safe='')
        status, body = call('GET', address + '/status')
        state = json.loads(body).get('status', {}) if status == 200 else {}
        if state.get('status') in ('SUCCESS', 'FAILED'):
            print(f'{time.time() - began:.0f} s', file, state.get('status'), state.get('duration'), (state.get('errorMsg') or '')[:500], flush=True)
            if state.get('status') == 'FAILED': print(call('GET', address + '/log')[1].decode(errors='replace')[-2500:])
            del tasks[task]
    if time.time() - began > 400: sys.exit(f'still loading: {tasks} {status} {body[:300]}')
while True:
    status, body = call('POST', 'http://127.0.0.1:8888/druid/v2/sql', {'query': "SELECT TABLE_NAME, COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'druid' GROUP BY 1", 'resultFormat': 'array'})
    seen = json.loads(body) if status == 200 else []
    if len(seen) >= 11: break
    if time.time() - began > 520: print('only', seen, status, body[:300]); break
    time.sleep(2)
print(f'every table is there after {time.time() - began:.0f} s', seen, flush=True)
