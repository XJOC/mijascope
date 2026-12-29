// What the published server can read of a Dolt database, its history included.
// All data is generated. One RESULT line per item.
//
//   node qa/dolt.mjs <published binary>
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const IMAGE = 'dolthub/dolt-sql-server:latest';
const DB_PORT = 3306;
const ROOT = { user: 'root', password: 'sample-root' };
const READER = { user: 'reader', password: 'sample-read' };
const result = (item, ok, more = {}) => console.log(`RESULT ${JSON.stringify({ item, ok, ...more })}`);
const short = (value, size = 400) => (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, size);

const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
docker(['run', '-d', '--name', 'db', '-p', `127.0.0.1:${DB_PORT}:${DB_PORT}`, '-e', `DOLT_ROOT_PASSWORD=${ROOT.password}`, '-e', 'DOLT_ROOT_HOST=%', IMAGE]);
const client = (sql, who = ROOT, db = 'shop') =>
  docker(['run', '--rm', '-i', '--network', 'host', 'mariadb:11.8', 'mariadb', '--skip-ssl', '-h127.0.0.1', `-P${DB_PORT}`, `-u${who.user}`, `-p${who.password}`, '-N', '-B', ...(db ? [db] : [])], sql);
const reason = error => String(error.stderr || error.message).trim().split('\n').slice(-3).join(' / ').slice(0, 300);
const attempt = (sql, who, db) => {
  try { return { ok: true, answer: client(sql, who, db) }; } catch (error) { return { ok: false, answer: reason(error) }; }
};
const doltLog = () => {
  const logs = spawnSync('docker', ['logs', 'db'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return `${logs.stdout}${logs.stderr}`.split('\n');
};

for (let i = 0; ; i += 1) {
  if (attempt('SELECT 1', ROOT, '').ok) break;
  if (i === 60) { console.log(doltLog().join('\n')); exit(1); }
  await sleep(2000);
}
result('versions', true, {
  dolt_version: client('SELECT dolt_version()', ROOT, ''),
  version: client('SELECT version()', ROOT, ''),
  image: docker(['image', 'inspect', '--format', '{{index .RepoDigests 0}}', IMAGE]),
});

// Generated history: four commits on four days, a branch with one more.
const order = n => `(${n}, '${['paid', 'sent', 'returned'][n % 3]}', '${['Riyadh', 'Jeddah', 'Abha'][n % 3]}', ${((n % 40) * 7.25 + 10).toFixed(2)}, '2026-${10 + (n % 3)}-${String(1 + (n % 28)).padStart(2, '0')} 10:00:00')`;
const orders = (from, to) => `INSERT INTO orders VALUES ${Array.from({ length: to - from + 1 }, (_, i) => order(from + i)).join(', ')};`;
const commit = (day, message, changes) => {
  const at = `${day}T09:00:00`;
  client(`SET @@dolt_committer_date = '${at}'; ${changes} CALL dolt_commit('-A', '-m', '${message}', '--date', '${at}');`);
};
client('CREATE DATABASE shop;', ROOT, '');
commit('2026-12-20', 'first orders', `CREATE TABLE orders (num INT PRIMARY KEY, status VARCHAR(20), city VARCHAR(40), total DECIMAL(10,2), ordered_at DATETIME NOT NULL); ${orders(1, 30)}`);
commit('2026-12-22', 'second batch', orders(31, 60));
commit('2026-12-24', 'third batch and shipping', `${orders(61, 90)} UPDATE orders SET status = 'sent' WHERE num <= 12;`);
commit('2026-12-26', 'price correction', 'UPDATE orders SET total = total + 5 WHERE num <= 20; DELETE FROM orders WHERE num > 85;');
client(`CALL dolt_checkout('-b', 'feature'); SET @@dolt_committer_date = '2026-12-27T09:00:00'; UPDATE orders SET status = 'returned' WHERE num <= 10; CALL dolt_commit('-a', '-m', 'try a return rule', '--date', '2026-12-27T09:00:00');`);
client(`CREATE USER '${READER.user}'@'%' IDENTIFIED BY '${READER.password}'; GRANT SELECT ON shop.* TO '${READER.user}'@'%';`, ROOT, '');
const state = () => client('SELECT (SELECT COUNT(*) FROM dolt_commits), (SELECT COUNT(*) FROM orders), (SELECT SUM(total) FROM orders), (SELECT COUNT(*) FROM dolt_status)');
const before = state();
result('sample data', true, {
  commits: client('SELECT date, message FROM dolt_log ORDER BY date').split('\n'),
  branches: client('SELECT name FROM dolt_branches ORDER BY name').split('\n'),
  grants: client(`SHOW GRANTS FOR '${READER.user}'@'%'`).split('\n'),
});

const PORT = 8099;
const origin = `http://127.0.0.1:${PORT}`;
const data = mkdtempSync(join(tmpdir(), 'mijhar-'));
const log = join(data, 'log.txt');
const output = openSync(log, 'a');
const server = spawn(resolve(argv[2]), [], { cwd: data, env: { DATABASE_PATH: join(data, 'mijhar.db'), BIND_ADDR: `127.0.0.1:${PORT}`, PUBLIC_URL: origin }, stdio: ['ignore', output, output] });
const toolLog = () => readFileSync(log, 'utf8').replace(/\x1b\[[0-9;]*m/g, '').split('\n');

let cookie = '';
async function ask(method, path, body) {
  const answer = await fetch(`${origin}/api/v1${path}`, { method, headers: { origin, cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const set = answer.headers.getSetCookie().find(one => one.startsWith('mijhar_session='));
  if (set) cookie = set.split(';')[0];
  const text = await answer.text();
  let read;
  try { read = text && JSON.parse(text); } catch { read = text; }
  return { status: answer.status, body: read };
}
for (let i = 0; i < 100; i += 1) { if ((await fetch(`${origin}/api/v1/health`).catch(() => null))?.ok) break; await sleep(100); }
await ask('POST', '/auth/setup', { email: 'admin@example.invalid', name: 'Admin', password: 'generated-admin-word' });

async function project(slug, dbName, who) {
  const made = await ask('POST', '/admin/projects', { name: slug, slug, kind: 'mysql', db_name: dbName, env_url_key: null, connection: { host: '127.0.0.1', port: DB_PORT, ...who }, max_connections: 2, max_rows: 5000, max_bytes: 1048576, query_timeout_ms: 10000, is_active: true });
  if (made.status !== 201) { result(`add project ${dbName} as ${who.user}`, false, { answer: `${made.status} ${short(made.body)}` }); return null; }
  return { id: made.body.id, db: dbName, who };
}
const main = await project('shop', 'shop', READER);
const asRoot = await project('shop-root', 'shop', ROOT);
const run = (on, body) => ask('POST', `/projects/${on.id}/preview-sql`, { filters: [], values: {}, ...body });
const answered = answer => (answer.status === 200 ? short(answer.body?.rows?.slice(0, 8) ?? answer.body) : `${answer.status} ${short(answer.body)}`);
const marks = () => ({ tool: toolLog().length, dolt: doltLog().length });
const since = from => ({
  tool: toolLog().slice(from.tool - 1).filter(line => /WARN|ERROR|refused|guard/.test(line)).map(line => line.replace(/^\S+\s+/, '').slice(0, 300)).slice(-4),
  dolt: doltLog().slice(from.dolt - 1).filter(line => /level=(warn|error)|[Ee]rror/.test(line)).map(line => line.slice(0, 400)).slice(-4),
});
const cell = value => (value === null ? 'NULL' : String(value).replace(/^(\d{4}-\d\d-\d\d)T/, '$1 ').replace(/( \d\d:\d\d:\d\d)\.0+$/, '$1'));
const table = rows => rows.map(row => row.map(cell).join('\t')).join('\n');
const direct = (sql, db) => attempt(sql, READER, db);
const plain = text => text.replace(/( \d\d:\d\d:\d\d)\.0+(?=\t|\n|$)/g, '$1');

// A failure is asked again as root, and of Dolt's own client, to find its side.
async function why(on, body, sql) {
  const found = {};
  const root = await project(`r${Math.random().toString(36).slice(2, 8)}`, on.db, ROOT);
  if (root) found.asRoot = answered(await run(root, body));
  if (sql) found.doltClient = short(direct(sql, on.db));
  return found;
}
async function reads(item, on, sql) {
  const from = marks();
  const answer = await run(on, { sql });
  const ok = answer.status === 200;
  const more = { sql, answer: answered(answer) };
  if (ok) {
    const own = direct(sql, on.db);
    more.rows = answer.body.rows.length;
    more.sameAsDoltClient = own.ok && plain(own.answer) === table(answer.body.rows);
    if (!more.sameAsDoltClient) more.doltClient = short(own);
  } else Object.assign(more, { log: since(from) }, await why(on, { sql }, sql));
  result(item, ok, more);
  return ok;
}
const builder = (name, breakdown, measure) => ({ builder: { version: 1, table: name, joins: [], computed: [], conditions: [], measures: [measure], breakdowns: [breakdown], columns: [], sort: [{ by: { result: breakdown.as }, dir: 'asc' }], limit: null } });
const byStatus = builder('orders', { column: { table: 'orders', name: 'status' }, bucket: null, as: 'status' }, { fn: 'count', as: 'n' });
const byMonth = builder('orders', { column: { table: 'orders', name: 'ordered_at' }, bucket: 'month', as: 'month' }, { fn: 'sum', column: { table: 'orders', name: 'total' }, as: 'total' });
async function builds(item, on, body, expectedSql) {
  const from = marks();
  const answer = await run(on, body);
  const ok = answer.status === 200;
  const more = { answer: answered(answer) };
  if (ok) more.sameAsDoltClient = plain(direct(expectedSql, on.db).answer) === table(answer.body.rows);
  else Object.assign(more, { log: since(from) }, await why(on, body));
  result(item, ok, more);
}
const statusSql = 'SELECT status, COUNT(*) FROM orders GROUP BY status ORDER BY status';
const monthSql = "SELECT DATE_FORMAT(ordered_at, '%Y-%m-01') AS m, SUM(total) FROM orders GROUP BY m ORDER BY m";

async function basics(prefix, on) {
  const tested = await ask('POST', `/admin/projects/${on.id}/test`);
  result(`${prefix}connect`, tested.status === 200 && tested.body?.ok === true, { answer: short(tested.body) });
  const from = marks();
  const schema = await ask('GET', `/projects/${on.id}/schema`);
  const names = schema.body?.tables?.map(one => one.name);
  result(`${prefix}list tables`, Boolean(names?.includes('orders')), { answer: names ? short(names) : `${schema.status} ${short(schema.body)}`, ...(!names?.includes('orders') && { log: since(from) }) });
  const rows = await ask('GET', `/projects/${on.id}/tables/orders/rows?page=1&per_page=50`);
  result(`${prefix}browse table rows`, rows.status === 200 && rows.body?.rows?.length > 0, { answer: answered(rows).slice(0, 160) });
  await reads(`${prefix}grouped query`, on, 'SELECT status, COUNT(*) AS n, SUM(total) AS t FROM orders GROUP BY status ORDER BY status');
  await reads(`${prefix}dates`, on, 'SELECT num, ordered_at, total FROM orders ORDER BY num LIMIT 3');
  await reads(`${prefix}window function`, on, 'WITH s AS (SELECT status, SUM(total) AS t FROM orders GROUP BY status) SELECT status, t, RANK() OVER (ORDER BY t DESC) AS place FROM s ORDER BY place');
  await builds(`${prefix}visual builder by status`, on, byStatus, statusSql);
  await builds(`${prefix}visual builder by month`, on, byMonth, monthSql);
}

await basics('', main);
for (const [item, sql] of [['UPDATE refused', 'UPDATE orders SET total = 0'], ['CALL dolt_commit refused', "CALL dolt_commit('--allow-empty', '-m', 'from the dashboard')"], ['SELECT dolt_commit() refused', "SELECT dolt_commit('--allow-empty', '-m', 'from the dashboard')"]]) {
  const answer = await run(main, { sql });
  const again = await run(asRoot, { sql });
  result(item, answer.status >= 400 && again.status >= 400, { sql, answer: answered(answer), asRoot: answered(again) });
}

const history = {
  'history: commits per day (dolt_log)': 'SELECT DATE(date) AS day, COUNT(*) AS commits FROM dolt_log GROUP BY DATE(date) ORDER BY day',
  'history: changed rows per day (dolt_diff_orders)': 'SELECT DATE(to_commit_date) AS day, diff_type, COUNT(*) AS changed FROM dolt_diff_orders GROUP BY DATE(to_commit_date), diff_type ORDER BY day, diff_type',
  'history: total over time (dolt_history_orders)': 'SELECT commit_date, COUNT(*) AS orders_count, SUM(total) AS total FROM dolt_history_orders GROUP BY commit_hash, commit_date ORDER BY commit_date',
};
for (const [item, sql] of Object.entries(history)) await reads(item, main, sql);
await reads("AS OF 'HEAD~2'", main, "SELECT COUNT(*) AS n, SUM(total) AS t FROM orders AS OF 'HEAD~2'");
await reads("AS OF 'feature' (branch)", main, "SELECT status, COUNT(*) AS n FROM orders AS OF 'feature' GROUP BY status ORDER BY status");
await reads('table function dolt_diff()', main, "SELECT diff_type, COUNT(*) AS n FROM dolt_diff('HEAD~2', 'HEAD', 'orders') GROUP BY diff_type ORDER BY diff_type");
await reads('dolt_branches', main, 'SELECT name, latest_commit_message FROM dolt_branches ORDER BY name');

// Other ways to reach a past state, for a dashboard that cannot write AS OF.
await reads('past state through dolt_history_orders and HASHOF', main, "SELECT COUNT(*) AS n, SUM(total) AS t FROM dolt_history_orders WHERE commit_hash = HASHOF('HEAD~2')");
await reads('database-qualified branch name in SQL', main, 'SELECT COUNT(*) AS n FROM `shop/feature`.orders');

// The history queries saved as line charts and run again.
const folder = await ask('POST', '/admin/folders', { parent_id: null, name: 'History', sort_order: 0 });
const charts = [['commits per day', 'history: commits per day (dolt_log)', 'day', 'commits'], ['total over time', 'history: total over time (dolt_history_orders)', 'commit_date', 'total']];
for (const [title, key, x, y] of charts) {
  const saved = await ask('POST', '/admin/questions', { folder_id: folder.body?.id, title, chart_type: 'line', project_id: main.id, sql_query: history[key], visual_config: { x, y: [y] }, filters: [] });
  const ran = saved.status === 201 ? await ask('POST', `/questions/${saved.body.id}/run`, { filters: {} }) : null;
  result(`saved line chart: ${title}`, ran?.status === 200 && ran.body.rows.length > 1, { answer: ran ? answered(ran) : `${saved.status} ${short(saved.body)}` });
}

// A project whose database name is a branch, and one whose name is a commit.
const branch = await project('shop-feature', 'shop/feature', READER);
if (branch) {
  await basics('branch project shop/feature: ', branch);
  await reads('branch project shop/feature: commits per day', branch, history['history: commits per day (dolt_log)']);
}
const hash = client("SELECT HASHOF('HEAD~2')");
const past = await project('shop-past', `shop/${hash}`, READER);
if (past) {
  const tested = await ask('POST', `/admin/projects/${past.id}/test`);
  result('commit project shop/<hash>: connect', tested.body?.ok === true, { db_name: past.db, answer: short(tested.body) });
  const schema = await ask('GET', `/projects/${past.id}/schema`);
  result('commit project shop/<hash>: list tables', Boolean(schema.body?.tables?.some(one => one.name === 'orders')), { answer: short(schema.body, 200) });
  await reads('commit project shop/<hash>: past state', past, 'SELECT COUNT(*) AS n, SUM(total) AS t FROM orders');
}

result('nothing written through the dashboard', state() === before, { before, after: state() });
// What Dolt itself allows the SELECT-only user, without the dashboard.
for (const [item, sql] of [['Dolt refuses UPDATE from the SELECT-only user', 'UPDATE orders SET total = 0'], ['Dolt refuses CALL dolt_commit from the SELECT-only user', "CALL dolt_commit('--allow-empty', '-m', 'direct, not through the dashboard')"]]) {
  const tried = direct(sql, 'shop');
  result(item, !tried.ok, { sql, answer: tried.answer });
}
// A view holding AS OF, made by whoever owns the database, read by the dashboard.
const view = attempt("CREATE VIEW orders_on_feature AS SELECT * FROM orders AS OF 'feature'");
if (view.ok) await reads('AS OF inside a view made in Dolt', main, 'SELECT status, COUNT(*) AS n FROM orders_on_feature GROUP BY status ORDER BY status');
else result('AS OF inside a view made in Dolt', false, { answer: view.answer });
server.kill();
exit(0);
