// Which databases that speak the MySQL or PostgreSQL protocol the published
// server can read as it is. All data is generated.
//
//   node qa/engines.mjs <published binary> <engine>
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { argv } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const mysql = (image, port, extra = {}) => ({ image, port, kind: 'mysql', user: 'root', password: '', db: 'shop', prepare: 'CREATE DATABASE IF NOT EXISTS shop', ...extra });
const postgres = (image, port, extra = {}) => ({ image, port, kind: 'postgres', user: 'postgres', password: 'sample-root', db: 'postgres', schema: 'public', time: 'TIMESTAMP', ...extra });
const GREPTIME = ['standalone', 'start', '--user-provider', 'static_user_provider:cmd:admin=sample-root', '--http-addr', '0.0.0.0:4000', '--mysql-addr', '0.0.0.0:4002', '--postgres-addr', '0.0.0.0:4003'];
const GREPTIME_TABLE = { time: 'TIMESTAMP(3)', key: ', TIME INDEX (ordered_at), PRIMARY KEY (num)' };
const ENGINES = {
  tidb: mysql('pingcap/tidb:v8.5.8', 4000, { lock: "ALTER USER 'root'@'%' IDENTIFIED BY 'sample-root'" }),
  dolt: mysql('dolthub/dolt-sql-server:latest', 3306, { settings: ['DOLT_ROOT_PASSWORD=sample-root', 'DOLT_ROOT_HOST=%'], password: 'sample-root' }),
  percona: mysql('percona/percona-server:8.4', 3306, { settings: ['MYSQL_ROOT_PASSWORD=sample-root', 'MYSQL_ROOT_HOST=%'], password: 'sample-root' }),
  databend: mysql('datafuselabs/databend:latest', 3307, { settings: ['QUERY_DEFAULT_USER=admin', 'QUERY_DEFAULT_PASSWORD=sample-root'], user: 'admin', password: 'sample-root' }),
  greptime: mysql('greptime/greptimedb:latest', 4002, { args: GREPTIME, user: 'admin', password: 'sample-root', ...GREPTIME_TABLE }),
  starrocks: mysql('starrocks/allin1-ubuntu:latest', 9030, { lock: "SET PASSWORD FOR 'root' = PASSWORD('sample-root')", suffix: ' DISTRIBUTED BY HASH(num) BUCKETS 1 PROPERTIES ("replication_num" = "1")' }),
  risingwave: postgres('risingwavelabs/risingwave:latest', 4566, { args: ['single_node'], user: 'root', password: '', db: 'dev', after: 'FLUSH', columns: 'num INT, status VARCHAR, city VARCHAR, total DECIMAL, ordered_at TIMESTAMP' }),
  materialize: postgres('materialize/materialized:latest', 6875, { user: 'materialize', password: '', db: 'materialize' }),
  cockroach: postgres('cockroachdb/cockroach:latest', 26257, { args: ['start-single-node', '--insecure'], user: 'root', password: '', db: 'defaultdb' }),
  crate: postgres('crate:latest', 5432, { args: ['-Cdiscovery.type=single-node'], user: 'crate', password: '', db: 'doc', schema: 'doc', after: 'REFRESH TABLE orders' }),
  greptimepg: postgres('greptime/greptimedb:latest', 4003, { args: GREPTIME, user: 'admin', password: 'sample-root', db: 'public', ...GREPTIME_TABLE }),
  timescale: postgres('timescale/timescaledb:latest-pg17', 5432, { settings: ['POSTGRES_PASSWORD=sample-root'] }),
  paradedb: postgres('paradedb/paradedb:latest', 5432, { settings: ['POSTGRES_PASSWORD=sample-root'] }),
  yugabyte: postgres('yugabytedb/yugabyte:latest', 5433, { args: ['bin/yugabyted', 'start', '--background=false'], user: 'yugabyte', password: '', db: 'yugabyte' }),
};
const [binary, name] = argv.slice(2);
const engine = ENGINES[name];
const found = { engine: name, image: engine.image };
const finish = () => { console.log(`RESULT ${JSON.stringify(found)}`); process.exit(0); };

const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
docker(['run', '-d', '--name', 'db', '-p', `127.0.0.1:${engine.port}:${engine.port}`, ...(engine.settings ?? []).flatMap(one => ['-e', one]), engine.image, ...(engine.args ?? [])]);
const url = () => `postgres://${engine.user}${engine.password && `:${engine.password}`}@127.0.0.1:${engine.port}/${engine.db}`;
const client = (sql, db) => engine.kind === 'mysql'
  ? docker(['run', '--rm', '-i', '--network', 'host', 'mariadb:11.8', 'mariadb', '--skip-ssl', '-h127.0.0.1', `-P${engine.port}`, `-u${engine.user}`, ...(engine.password ? [`-p${engine.password}`] : []), '-N', '-B', ...(db ? [db] : [])], sql)
  : docker(['run', '--rm', '-i', '--network', 'host', 'postgres:17', 'psql', '-At', '-v', 'ON_ERROR_STOP=1', url()], sql);
const reason = error => String(error.stderr || error.message).trim().split('\n').slice(-4).join(' / ').slice(0, 300);

let last = '';
for (let i = 0; i < 60; i += 1) {
  try {
    found.version = client('SELECT version()').slice(0, 90);
    break;
  } catch (error) {
    last = reason(error);
    await sleep(2000);
  }
}
if (!found.version) { found.stopped = `the database did not answer its own client: ${last}`; finish(); }
const rows = Array.from({ length: 90 }, (_, i) => `(${i + 1}, '${['paid', 'sent', 'returned'][i % 3]}', '${['Riyadh', 'Jeddah', 'Abha'][i % 3]}', ${(i * 7.25 + 10).toFixed(2)}, '2026-${10 + (i % 3)}-${String(1 + (i % 28)).padStart(2, '0')} 10:00:00')`);
try {
  if (engine.lock) { client(engine.lock); engine.password = 'sample-root'; }
  if (engine.prepare) client(engine.prepare);
  const columns = engine.columns ?? `num INT NOT NULL, status VARCHAR(20), city VARCHAR(40), total DECIMAL(10,2), ordered_at ${engine.time ?? 'DATETIME'} NOT NULL${engine.key ?? ''}`;
  // Some need a moment after their first answer before they can hold a table.
  for (let i = 0; ; i += 1) {
    try { client(`CREATE TABLE orders (${columns})${engine.suffix ?? ''};`, engine.db); break; } catch (error) { if (i === 20) throw error; await sleep(4000); }
  }
  client(`INSERT INTO orders (num, status, city, total, ordered_at) VALUES ${rows.join(', ')};`, engine.db);
  if (engine.after) client(`${engine.after};`, engine.db);
} catch (error) { found.stopped = `my sample table: ${reason(error)}`; finish(); }

const PORT = 8099;
const origin = `http://127.0.0.1:${PORT}`;
const data = mkdtempSync(join(tmpdir(), 'mijhar-'));
const log = join(data, 'log.txt');
const output = openSync(log, 'a');
spawn(resolve(binary), [], { cwd: data, env: { DATABASE_PATH: join(data, 'mijhar.db'), BIND_ADDR: `127.0.0.1:${PORT}`, PUBLIC_URL: origin, SAMPLE_URL: url() }, stdio: ['ignore', output, output] });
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
const where = engine.kind === 'mysql'
  ? { env_url_key: null, connection: { host: '127.0.0.1', port: engine.port, user: engine.user, password: engine.password } }
  : { env_url_key: 'SAMPLE_URL', connection: null };
const made = await ask('POST', '/admin/projects', { name: 'Shop', slug: 'shop', kind: engine.kind, db_name: engine.schema ?? engine.db, max_connections: 2, max_rows: 5000, max_bytes: 1048576, query_timeout_ms: 10000, is_active: true, ...where });
if (made.status !== 201) { found.stopped = `adding it: ${made.status} ${JSON.stringify(made.body)}`; finish(); }
const id = made.body.id;
const brief = answer => (answer.status === 200 ? JSON.stringify(answer.body?.rows?.slice(0, 3) ?? answer.body).slice(0, 160) : `${answer.status} ${JSON.stringify(answer.body).slice(0, 160)}`);
found.connects = brief(await ask('POST', `/admin/projects/${id}/test`));
const schema = await ask('GET', `/projects/${id}/schema`);
found.lists = schema.status === 200 ? JSON.stringify(schema.body).includes('orders') : brief(schema);
const run = body => ask('POST', `/projects/${id}/preview-sql`, { filters: [], values: {}, ...body });
found.sql = brief(await run({ sql: 'SELECT status, COUNT(*) AS n, SUM(total) AS t FROM orders GROUP BY status ORDER BY status' }));
found.dates = brief(await run({ sql: 'SELECT num, ordered_at, total FROM orders ORDER BY num LIMIT 2' }));
found.window = brief(await run({ sql: 'WITH s AS (SELECT status, SUM(total) AS t FROM orders GROUP BY status) SELECT status, t, RANK() OVER (ORDER BY t DESC) AS place FROM s ORDER BY place' }));
found.refusesUpdate = (await run({ sql: 'UPDATE orders SET total = 0' })).status >= 400;
if (engine.kind === 'mysql') {
  const builder = (breakdown, measure) => run({ builder: { version: 1, table: 'orders', joins: [], computed: [], conditions: [], measures: [measure], breakdowns: [breakdown], columns: [], sort: [{ by: { result: breakdown.as }, dir: 'asc' }], limit: null } });
  found.builder = brief(await builder({ column: { table: 'orders', name: 'status' }, bucket: null, as: 'status' }, { fn: 'count', as: 'n' }));
  found.byMonth = brief(await builder({ column: { table: 'orders', name: 'ordered_at' }, bucket: 'month', as: 'month' }, { fn: 'sum', column: { table: 'orders', name: 'total' }, as: 'total' }));
}
const lines = readFileSync(log, 'utf8').split('\n').filter(line => /WARN|ERROR/.test(line));
found.log = [...new Set(lines.map(line => line.replace(/\x1b\[[0-9;]*m/g, '').replace(/^\S+\s+/, '')))].slice(0, 5);
finish();
