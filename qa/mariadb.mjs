// What the published server does on one version of MariaDB, for the facts of a
// page in MariaDB's own documentation.
//
//   node qa/mariadb.mjs <published binary> <container>
//
// Everything is generated: a small shop, and a user who may only read it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const [binary, container] = argv.slice(2);
const PORT = 8099;
const origin = `http://127.0.0.1:${PORT}`;
let failed = 0;
const say = (ok, text) => { if (!ok) failed += 1; console.log(`${ok ? 'ok   ' : 'WRONG'} ${text}`); };
const root = sql => execFileSync('docker', ['exec', '-i', container, 'mariadb', '-h127.0.0.1', '-uroot', '-psample-root', '-N', '-B', 'shop'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();

const data = mkdtempSync(join(tmpdir(), 'mijhar-'));
const server = spawn(resolve(binary), [], { cwd: data, env: { DATABASE_PATH: join(data, 'mijhar.db'), BIND_ADDR: `127.0.0.1:${PORT}`, PUBLIC_URL: origin }, stdio: 'ignore' });
let cookie = '';
async function ask(method, path, body) {
  const answer = await fetch(`${origin}/api/v1${path}`, { method, headers: { origin, cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const set = answer.headers.getSetCookie().find(one => one.startsWith('mijhar_session='));
  if (set) cookie = set.split(';')[0];
  const text = await answer.text();
  let read; try { read = text && JSON.parse(text); } catch { read = text; }
  return { status: answer.status, body: read };
}
for (let i = 0; i < 100; i += 1) { if ((await fetch(`${origin}/api/v1/health`).catch(() => null))?.ok) break; await sleep(100); }

const version = root('SELECT VERSION()');
console.log(`== MariaDB ${version}`);
assert.equal((await ask('POST', '/auth/setup', { email: 'admin@example.invalid', name: 'Admin', password: 'generated-admin-word' })).status, 201);
let count = 0;
async function connect(name, user, password) {
  count += 1;
  const made = await ask('POST', '/admin/projects', {
    name, slug: `shop-${count}`, kind: 'mysql', env_url_key: null, connection: { host: '127.0.0.1', port: 3306, user, password }, db_name: 'shop',
    max_connections: 2, max_rows: 5000, max_bytes: 1048576, query_timeout_ms: 1500, is_active: true,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { id: made.body.id, tried: await ask('POST', `/admin/projects/${made.body.id}/test`) };
}

root("SET GLOBAL log_output = 'TABLE'; SET GLOBAL general_log = ON;");
const { id, tried } = await connect('Shop', 'reader', 'sample-reader');
say(tried.status === 200 && tried.body?.ok === true, `a user with SELECT only connects: ${JSON.stringify(tried.body)}`);

const schema = await ask('GET', `/projects/${id}/schema`);
say(schema.status === 200 && JSON.stringify(schema.body).includes('orders'), 'the tables are listed');
const run = body => ask('POST', `/projects/${id}/preview-sql`, { filters: [], values: {}, ...body });
const first = answer => JSON.stringify(answer.body?.rows?.slice(0, 3) ?? answer.body);
const col = (table, name) => ({ table, name });
const built = await run({ builder: {
  version: 1, table: 'orders', joins: [{ table: 'customers', kind: 'left', from: 'orders', column: 'customer_id', ref_column: 'id' }], computed: [], conditions: [],
  measures: [{ fn: 'count', as: 'n' }], breakdowns: [{ column: col('customers', 'city'), bucket: null, as: 'city' }], columns: [], sort: [{ by: { result: 'n' }, dir: 'desc' }], limit: null } });
say(built.status === 200 && built.body.rows.length === 4, `a question with a join, from the builder: ${built.status} ${first(built)}`);
const plain = await run({ builder: { version: 1, table: 'orders', joins: [], computed: [], conditions: [], measures: [{ fn: 'count', as: 'n' }], breakdowns: [{ column: col('orders', 'status'), bucket: null, as: 'status' }], columns: [], sort: [{ by: { result: 'status' }, dir: 'asc' }], limit: null } });
say(plain.status === 200 && JSON.stringify(plain.body.rows).match(/300/g)?.length === 3, `a question from the builder: ${first(plain)}`);
const month = await run({ builder: { version: 1, table: 'orders', joins: [], computed: [], conditions: [], measures: [{ fn: 'sum', column: col('orders', 'total'), as: 'total' }], breakdowns: [{ column: col('orders', 'ordered_at'), bucket: 'month', as: 'month' }], columns: [], sort: [{ by: { result: 'month' }, dir: 'asc' }], limit: null } });
say(month.status === 200, `a sum by month: ${month.status} ${first(month)}`);
const sql = await run({ sql: 'WITH s AS (SELECT status, SUM(total) AS t FROM orders GROUP BY status) SELECT status, t, RANK() OVER (ORDER BY t DESC) AS place FROM s ORDER BY place' });
say(sql.status === 200, `SQL with a common table expression and a window function: ${first(sql)}`);
for (const text of ["UPDATE orders SET total = 0", "DELETE FROM orders", "SELECT * FROM orders INTO OUTFILE '/tmp/x'", 'SELECT 1; DROP TABLE orders', '/*M! DELETE FROM orders */']) {
  const refused = await run({ sql: text });
  say(refused.status >= 400, `refused: ${text} (${refused.status} ${refused.body?.code})`);
}
const started = Date.now();
const slow = await run({ sql: 'SELECT COUNT(*) AS n FROM orders a, orders b, orders c, orders d WHERE a.total + b.total + c.total + d.total = 7' });
const took = Date.now() - started;
say(slow.status >= 400 && took < 6000, `a query over its 1.5 s limit is stopped: ${slow.status} ${slow.body?.code} after ${took} ms`);
await sleep(500);
say(root("SELECT COUNT(*) FROM information_schema.processlist WHERE user = 'reader' AND command = 'Query'") === '0', 'and nothing of it still runs on the server');

const seen = root("SELECT DISTINCT CONVERT(argument USING utf8mb4) FROM mysql.general_log WHERE user_host LIKE 'reader%' AND (argument LIKE 'SET SESSION%')");
console.log(seen.split('\n').map(line => `      said to the server: ${line}`).join('\n'));
say(/TRANSACTION READ ONLY/.test(seen) && /max_statement_time/.test(seen), 'each session is read-only and has a max_statement_time');

for (const [plugin, library, words] of [['ed25519', 'auth_ed25519', "USING PASSWORD('sample-word')"], ['parsec', 'auth_parsec', "USING PASSWORD('sample-word')"], ['caching_sha2_password', 'auth_mysql_sha2', "USING PASSWORD('sample-word')"]]) {
  try {
    try { root(`INSTALL SONAME '${library}'`); } catch (error) { if (!/already|exists/i.test(String(error.stderr))) throw error; }
    root(`CREATE USER 'by_${plugin}'@'%' IDENTIFIED VIA ${plugin} ${words}; GRANT SELECT ON shop.* TO 'by_${plugin}'@'%';`);
  } catch (error) { console.log(`      ${plugin}: not on this server (${String(error.stderr).trim().split('\n').at(-1).slice(0, 140)})`); continue; }
  const { tried: result } = await connect(`Shop by ${plugin}`, `by_${plugin}`, 'sample-word');
  console.log(`      an account with ${plugin}: ${result.status} ${JSON.stringify(result.body)}`);
}
server.kill('SIGTERM');
console.log(failed ? `${failed} WRONG` : 'ALL AS EXPECTED');
exit(failed ? 1 : 0);
