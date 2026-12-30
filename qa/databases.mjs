// Tries MijaScope, as published, against one database that speaks the MySQL or
// the PostgreSQL protocol: `node qa/databases.mjs <id>`. All data is generated
// and every password here is a throwaway value for a database that lives for
// the length of one job. Needs Linux, Docker, Node.js 22 and playwright.
//
// MijaScope answers a failure with a code only, so a failed request is sent a
// second time through a small relay that records what the database said.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { argv, env, exit } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const APP_IMAGE = 'ghcr.io/xjoc/mijhar:v2.20.2';
const ORIGIN = 'http://127.0.0.1:8080';
const RELAY_PORT = 15999;
const ADMIN = { email: 'admin@example.com', password: 'generated-admin-word' };
const READ = 'Sample-read-1';
const ROOT = 'Sample-root-1';

// 200 orders spread over the twelve months of 2025, one a day at most, so no
// two share a date. Order 5 and every fifth after it is in an Arabic-named
// city; order 7 has no city.
const CITIES = ['الرياض', 'London', 'Paris', 'Tokyo', 'Cairo'];
const ORDERS = Array.from({ length: 200 }, (_, k) => {
  const id = k + 1;
  const day = new Date(Date.UTC(2025, 0, 1 + Math.floor((k * 365) / 200))).toISOString().slice(0, 10);
  const cents = id === 1 ? 1250 : id === 2 ? 4000 : ((id * 7919) % 49000) + 1000;
  return { id, day, cents, city: id === 7 ? null : CITIES[id % 5], paid: id % 3 !== 0 };
});
const MONTHS = ORDERS.reduce((all, o) => all.set(o.day.slice(0, 7), (all.get(o.day.slice(0, 7)) ?? 0) + o.cents), new Map());
const TOTAL = ORDERS.reduce((sum, o) => sum + o.cents, 0);
const rowsSql = (stamp, money) => ORDERS.map(o => `(${o.id}, '${o.day}${stamp ? ' 00:00:00' : ''}', ${(o.cents / 100).toFixed(2)}${money}, ${o.city === null ? 'NULL' : `'${o.city}'`}, ${o.paid ? 'TRUE' : 'FALSE'})`).join(', ');

const plainTable = (name, extra = '') => `CREATE TABLE IF NOT EXISTS ${name} (id INT PRIMARY KEY, ordered_on DATE NOT NULL, amount DECIMAL(10,2) NOT NULL, city VARCHAR(40), paid BOOLEAN)${extra}`;
const olapTable = `CREATE TABLE IF NOT EXISTS shop.orders (id INT NOT NULL, ordered_on DATE NOT NULL, amount DECIMAL(10,2) NOT NULL, city VARCHAR(40), paid BOOLEAN) DUPLICATE KEY(id) DISTRIBUTED BY HASH(id) BUCKETS 1 PROPERTIES("replication_num" = "1")`;
const postgresReader = [`CREATE USER reader WITH PASSWORD '${READ}'`, 'GRANT CONNECT ON DATABASE shop TO reader', 'GRANT USAGE ON SCHEMA public TO reader', 'GRANT SELECT ON orders TO reader'];

// Every entry: how to start it, who fills it, what its reader is, and what a
// person would type into MijaScope.
const mysqlBase = { kind: 'mysql', client: 'mysql', db: 'shop', schema: 'shop', column: 'ordered_on', table: 'shop.orders', reader: ['reader', READ], create: ['CREATE DATABASE IF NOT EXISTS shop'] };
const pgBase = { kind: 'postgres', client: 'psql', db: 'shop', schema: 'public', column: 'ordered_on', table: 'orders', reader: ['reader', READ], create: [plainTable('orders')], accounts: postgresReader };
const greptime = {
  label: 'GreptimeDB', image: 'greptime/greptimedb:v1.3.3', ports: [4002, 4003], client: 'mysql', setupPort: 4002, admin: ['admin', ROOT], reader: ['reader', READ], db: 'shop', column: 'ordered_at', table: 'shop.orders', key: 'order_id',
  command: ['standalone', 'start', '--http-addr', '0.0.0.0:4000', '--mysql-addr', '0.0.0.0:4002', '--postgres-addr', '0.0.0.0:4003', `--user-provider=static_user_provider:cmd:admin=${ROOT},reader:ro=${READ}`],
  create: ['CREATE DATABASE IF NOT EXISTS shop', 'CREATE TABLE IF NOT EXISTS shop.orders (order_id INT, ordered_at TIMESTAMP TIME INDEX, amount DECIMAL(10,2), city STRING, paid BOOLEAN)'],
  accounts: [], accountNote: 'read-only user from the start option --user-provider (name:ro=password)',
};

const DATABASES = {
  starrocks: { ...mysqlBase, label: 'StarRocks', image: 'starrocks/allin1-ubuntu:4.2.1', port: 9030, admin: ['root', ''],
    create: [...mysqlBase.create, olapTable],
    accounts: [`CREATE USER 'reader'@'%' IDENTIFIED BY '${READ}'`, `GRANT SELECT ON ALL TABLES IN DATABASE shop TO USER 'reader'@'%'`] },
  doris: { ...mysqlBase, label: 'Apache Doris', image: 'apache/doris:all-in-one-4.1.5', port: 9030, admin: ['root', ''],
    browserFix: [{ why: 'as root: SET GLOBAL enable_server_side_prepared_statement = true', sql: ['SET GLOBAL enable_server_side_prepared_statement = true'] }],
    create: [...mysqlBase.create, olapTable],
    accounts: [`CREATE USER 'reader'@'%' IDENTIFIED BY '${READ}'`, `GRANT SELECT_PRIV ON shop.* TO 'reader'@'%'`] },
  databend: { ...mysqlBase, label: 'Databend', image: 'datafuselabs/databend:v1.2.978-patch-1', port: 3307, admin: ['admin', ROOT],
    env: { QUERY_DEFAULT_USER: 'admin', QUERY_DEFAULT_PASSWORD: ROOT },
    create: [...mysqlBase.create, 'CREATE TABLE IF NOT EXISTS shop.orders (id INT NOT NULL, ordered_on DATE NOT NULL, amount DECIMAL(10,2) NOT NULL, city VARCHAR NULL, paid BOOLEAN NULL)'],
    corrections: [{ why: 'as the admin: SET GLOBAL sql_mode = \'STRICT_TRANS_TABLES\'', sql: ['SET GLOBAL sql_mode = \'STRICT_TRANS_TABLES\''] }, { why: 'as the admin: SET GLOBAL sql_mode = \'\'', sql: ['SET GLOBAL sql_mode = \'\''] }],
    accounts: ['CREATE ROLE shop_reader', 'GRANT SELECT ON shop.* TO ROLE shop_reader', `CREATE USER reader IDENTIFIED BY '${READ}' WITH DEFAULT_ROLE = 'shop_reader'`, 'GRANT ROLE shop_reader TO reader'] },
  'greptime-mysql': { ...greptime, kind: 'mysql', port: 4002, schema: 'shop' },
  tidb: { ...mysqlBase, label: 'TiDB', image: 'pingcap/tidb:v8.5.8', port: 4000, admin: ['root', ''],
    create: [...mysqlBase.create, plainTable('shop.orders')],
    accounts: [`CREATE USER 'reader'@'%' IDENTIFIED BY '${READ}'`, `GRANT SELECT ON shop.* TO 'reader'@'%'`],
    corrections: [{ why: 'as root: SET GLOBAL tidb_enable_noop_functions = \'ON\'', sql: ['SET GLOBAL tidb_enable_noop_functions = \'ON\''] }] },
  oceanbase: { ...mysqlBase, label: 'OceanBase CE (mini)', image: 'oceanbase/oceanbase-ce:4.4.2.1-101000022026050611', port: 2881, admin: ['root@test', ROOT], reader: ['reader@test', READ],
    env: { MODE: 'mini', OB_TENANT_PASSWORD: ROOT }, wait: 720,
    create: [...mysqlBase.create, plainTable('shop.orders')],
    accounts: [`CREATE USER 'reader' IDENTIFIED BY '${READ}'`, `GRANT SELECT ON shop.* TO 'reader'`] },
  matrixone: { ...mysqlBase, label: 'MatrixOne', image: 'matrixorigin/matrixone:4.2.9', port: 6001, admin: ['root', '111'],
    create: [...mysqlBase.create, plainTable('shop.orders')],
    accounts: ['CREATE ROLE IF NOT EXISTS shop_reader', 'GRANT CONNECT ON ACCOUNT * TO shop_reader', 'GRANT SHOW TABLES ON DATABASE shop TO shop_reader', 'GRANT SELECT ON TABLE shop.* TO shop_reader', `CREATE USER reader IDENTIFIED BY '${READ}' DEFAULT ROLE shop_reader`, 'GRANT shop_reader TO reader'] },
  vitess: { ...mysqlBase, label: 'Vitess (vttestserver)', image: 'vitess/vttestserver:v24.0.6-mysql84', port: 33577, admin: ['root', ''], reader: ['reader', 'any-password'],
    env: { PORT: '33574', KEYSPACES: 'shop', NUM_SHARDS: '1', MYSQL_BIND_HOST: '0.0.0.0' }, wait: 400,
    create: [plainTable('shop.orders')], accounts: [], accountNote: 'vttestserver has no accounts: vtgate accepts any user and password' },

  cockroach: { ...pgBase, label: 'CockroachDB', image: 'cockroachdb/cockroach:v26.4.3', port: 26257, admin: ['owner', ROOT],
    env: { COCKROACH_DATABASE: 'shop', COCKROACH_USER: 'owner', COCKROACH_PASSWORD: ROOT },
    command: ['start-single-node', '--accept-sql-without-tls'],
    browserFix: [
      { why: 'as the admin: ALTER ROLE reader SET allow_unsafe_internals = true', sql: ['ALTER ROLE reader SET allow_unsafe_internals = true'] },
      // A table without statistics has NULL where MijaScope reads its row count.
      { why: 'that, and as the admin: ANALYZE orders', sql: ['ANALYZE orders'], show: 'SET allow_unsafe_internals = true; SELECT c.relname, c.reltuples::bigint IS NULL AS no_row_count FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = \'public\' AND c.relname = \'orders\'' },
    ] },
  questdb: { ...pgBase, label: 'QuestDB', image: 'questdb/questdb:10.4.0', port: 8812, db: 'qdb', admin: ['admin', ROOT], column: 'ordered_at', money: 'm',
    env: { QDB_PG_USER: 'admin', QDB_PG_PASSWORD: ROOT, QDB_PG_READONLY_USER_ENABLED: 'true', QDB_PG_READONLY_USER: 'reader', QDB_PG_READONLY_PASSWORD: READ },
    create: ['CREATE TABLE IF NOT EXISTS orders (id INT, ordered_at TIMESTAMP, amount DECIMAL(10,2), city VARCHAR, paid BOOLEAN) TIMESTAMP(ordered_at) PARTITION BY MONTH WAL'],
    accounts: [], accountNote: 'one read-only user, switched on with QDB_PG_READONLY_USER_ENABLED',
    month: 'SELECT date_trunc(\'month\', ordered_at) AS month_start, sum(amount) AS total FROM orders ORDER BY month_start' },
  crate: { ...pgBase, label: 'CrateDB', image: 'crate:6.5.4', port: 5432, db: 'doc', schema: 'doc', admin: ['crate', ''], column: 'ordered_at',
    command: ['crate', '-Cdiscovery.type=single-node', '-Cauth.host_based.enabled=true', '-Cauth.host_based.config.0.user=crate', '-Cauth.host_based.config.0.method=trust', '-Cauth.host_based.config.99.method=password'],
    create: ['CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, ordered_at TIMESTAMP WITHOUT TIME ZONE, amount NUMERIC(10,2), city TEXT, paid BOOLEAN)'],
    afterInsert: ['REFRESH TABLE orders'],
    accounts: [`CREATE USER reader WITH (password = '${READ}')`, 'GRANT DQL ON SCHEMA doc TO reader'],
    month: 'SELECT date_trunc(\'month\', ordered_at) AS month_start, sum(amount) AS total FROM orders GROUP BY 1 ORDER BY 1' },
  risingwave: { ...pgBase, label: 'RisingWave', image: 'risingwavelabs/risingwave:v3.1.2', port: 4566, db: 'dev', admin: ['root', ''], command: ['single_node'],
    create: ['CREATE TABLE IF NOT EXISTS orders (id INT PRIMARY KEY, ordered_on DATE, amount DECIMAL, city VARCHAR, paid BOOLEAN)'],
    afterInsert: ['FLUSH'],
    accounts: [`CREATE USER reader WITH PASSWORD '${READ}'`, 'GRANT CONNECT ON DATABASE dev TO reader', 'GRANT USAGE ON SCHEMA public TO reader', 'GRANT SELECT ON TABLE orders TO reader'] },
  materialize: { ...pgBase, label: 'Materialize', image: 'materialize/materialized:v26.56.0', port: 6875, db: 'materialize', admin: ['materialize', ''], reader: ['reader', ''],
    create: ['CREATE TABLE IF NOT EXISTS orders (id INT NOT NULL, ordered_on DATE NOT NULL, amount DECIMAL(10,2) NOT NULL, city VARCHAR(40), paid BOOLEAN)'],
    accounts: ['CREATE ROLE reader', 'GRANT USAGE ON DATABASE materialize TO reader', 'GRANT USAGE ON SCHEMA materialize.public TO reader', 'GRANT USAGE ON CLUSTER quickstart TO reader', 'GRANT SELECT ON TABLE orders TO reader'],
    accountNote: 'role without a password: the image checks no passwords' },
  cedardb: { ...pgBase, label: 'CedarDB', image: 'cedardb/cedardb:v2026-12-21', port: 5432, admin: ['admin', ROOT], reader: ['admin', ROOT], accounts: [],
    accountNote: 'the superuser: the Community edition refuses GRANT without a licence',
    tries: [`CREATE USER reader WITH PASSWORD '${READ}'`, 'GRANT SELECT ON orders TO reader'],
    env: { CEDAR_USER: 'admin', CEDAR_PASSWORD: ROOT, CEDAR_DB: 'shop' },
    corrections: [{ why: '?sslmode=disable at the end of the URL', params: 'sslmode=disable' }] },
  'greptime-pg': { ...greptime, kind: 'postgres', port: 4003, schema: 'shop' },
  timescale: { ...pgBase, label: 'TimescaleDB', image: 'timescale/timescaledb:2.32.3-pg18', port: 5432, admin: ['postgres', ROOT],
    env: { POSTGRES_PASSWORD: ROOT, POSTGRES_DB: 'shop' },
    // A hypertable's primary key holds its time column.
    create: ['CREATE TABLE IF NOT EXISTS orders (id INT NOT NULL, ordered_on DATE NOT NULL, amount DECIMAL(10,2) NOT NULL, city VARCHAR(40), paid BOOLEAN, PRIMARY KEY (id, ordered_on))', 'SELECT create_hypertable(\'orders\', \'ordered_on\', if_not_exists => TRUE)'] },
  paradedb: { ...pgBase, label: 'ParadeDB', image: 'paradedb/paradedb:0.28.5-pg18', port: 5432, admin: ['postgres', ROOT],
    env: { POSTGRES_PASSWORD: ROOT, POSTGRES_DB: 'shop' } },
  citus: { ...pgBase, label: 'Citus', image: 'citusdata/citus:15.0.0-pg18', port: 5432, admin: ['postgres', ROOT],
    env: { POSTGRES_PASSWORD: ROOT, POSTGRES_DB: 'shop' },
    create: [plainTable('orders'), 'SELECT create_distributed_table(\'orders\', \'id\')'],
    corrections: [{ why: '?sslmode=disable at the end of the URL', params: 'sslmode=disable' }] },
};

const id = argv[2];
const db = DATABASES[id];
if (!db) { console.log(`unknown database ${id}`); exit(2); }
const port = db.port;
const setupPort = db.setupPort ?? port;
const KEY = db.key ?? 'id';
const MONEY = db.money ?? '';
const oneRow = (id, column) => `INSERT INTO ${db.table} (${KEY}, ${column}, amount, city, paid) VALUES (${id}, '2025-06-15${column === 'ordered_at' ? ' 00:00:00' : ''}', 1.00${MONEY}, 'x', TRUE)`;

const lines = [];
const out = line => { console.log(line); lines.push(line); };
const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).trim();
const logsOf = (name, tail = 40) => { const r = spawnSync('docker', ['logs', '--tail', String(tail), name], { encoding: 'utf8', maxBuffer: 1 << 26 }); return `${r.stdout ?? ''}${r.stderr ?? ''}`; };
const short = (text, n = 600) => String(text).replace(/\s+/g, ' ').trim().slice(0, n);

// ---- the database and its own client ----
docker(['run', '-d', '--name', 'db', ...[...new Set(db.ports ?? [port])].flatMap(p => ['-p', `127.0.0.1:${p}:${p}`]), ...Object.entries(db.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]), db.image, ...(db.command ?? [])]);
const CLIENT_IMAGE = db.client === 'mysql' ? 'mariadb:11.8' : 'postgres:18';
docker(['run', '-d', '--name', 'cli', '--network', 'host', '--entrypoint', 'sleep', CLIENT_IMAGE, 'infinity']);

// Runs one statement as `who` with the database's usual client.
function run([user, password], statement) {
  const args = db.client === 'mysql'
    ? ['exec', '-i', 'cli', 'timeout', '60', 'mariadb', '--skip-ssl', '--default-character-set=utf8mb4', '--connect-timeout=5', '-h127.0.0.1', `-P${setupPort}`, `-u${user}`, ...(password ? [`-p${password}`] : []), '-N', '-B']
    : ['exec', '-i', '-e', `PGPASSWORD=${password}`, '-e', 'PGCONNECT_TIMEOUT=5', '-e', 'PGCLIENTENCODING=UTF8', 'cli', 'timeout', '60', 'psql', '-h', '127.0.0.1', '-p', String(setupPort), '-U', user, '-d', db.db, '-v', 'ON_ERROR_STOP=1', '-At'];
  return docker(args, statement);
}
const admin = statement => run(db.admin, statement);
// Materialize greets every connection with a NOTICE before its error.
const why = error => { const text = String(error.stderr || error.stdout || error.message); return short(text.slice(Math.max(0, text.indexOf('ERROR')))); };
const count = () => Number(admin(`SELECT COUNT(*) FROM ${db.table}`).split('\n').pop());

async function retried(statement, seconds) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    try { return admin(statement); } catch (error) {
      if (Date.now() > until) throw new Error(`setup: ${short(statement, 120)}: ${why(error)}`);
      await sleep(5000);
    }
  }
}

try {
  await retried('SELECT 1', db.wait ?? 300);
  // A cluster answers before it can make tables, so the first statements retry.
  for (const statement of db.create) await retried(statement, 180);
  await retried(`INSERT INTO ${db.table} (${KEY}, ${db.column}, amount, city, paid) VALUES ${rowsSql(db.column === 'ordered_at', MONEY)}`, 120);
  for (const statement of db.afterInsert ?? []) admin(statement);
  for (let i = 0; count() !== ORDERS.length; i += 1) {
    if (i === 30) throw new Error(`setup: ${count()} rows after the insert`);
    await sleep(2000);
  }
  for (const statement of db.accounts) await retried(statement, 60);
} catch (error) {
  out(`SETUP FAILED ${error.message}`);
  console.log(logsOf('db', 120));
  exit(1);
}
let version = 'unknown';
try { version = short(admin('SELECT version()'), 200); } catch (error) { version = why(error); }
out(`INFO ${db.label} image ${db.image}; SELECT version(): ${version}`);
out(`INFO account: ${db.accountNote ?? 'read-only user with SELECT grants'}`);
for (const statement of db.tries ?? []) {
  try { admin(statement); out(`INFO accepted: ${statement.replace(READ, '***')}`); } catch (error) { out(`INFO refused: ${statement.replace(READ, '***')} -> ${short(why(error), 200)}`); }
}
// The account a reader is told to make, tried with the database's own client.
try {
  out(`INFO the reader account counts ${run(db.reader, `SELECT COUNT(*) FROM ${db.table}`)} rows with the database's own client`);
  try {
    run(db.reader, oneRow(998, db.column));
    out(`INFO the reader account CAN INSERT with the database's own client (rows now ${count()})`);
    try { admin(`DELETE FROM ${db.table} WHERE ${KEY} = 998`); } catch (error) { out(`INFO could not remove the extra row: ${why(error)}`); }
    for (const statement of db.afterInsert ?? []) admin(statement);
    await sleep(3000);
  } catch (error) { out(`INFO the database refuses a write from the reader account: ${short(why(error), 200)}`); }
} catch (error) { out(`INFO the reader account does not work with the database's own client: ${why(error)}`); }

// ---- the statements MijaScope sends, tried one at a time with the client ----
function probes() {
  const list = db.kind === 'mysql'
    ? [
      `SET sql_mode=(SELECT CONCAT(@@sql_mode, ',NO_ENGINE_SUBSTITUTION')),NAMES 'utf8mb4'; SELECT CONCAT('sql_mode=[', @@SESSION.sql_mode, ']')`,
      'SET SESSION TRANSACTION READ ONLY',
      'SET SESSION sql_mode = \'\', max_execution_time = 10000',
      `SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${db.schema}' LIMIT 1001`,
      `SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${db.schema}' ORDER BY TABLE_NAME, ORDINAL_POSITION LIMIT 20001`,
      `SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = '${db.schema}' AND REFERENCED_TABLE_SCHEMA = TABLE_SCHEMA AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION LIMIT 5001`,
    ]
    : [
      'SET default_transaction_read_only = on', 'SET statement_timeout = 10000', `SET search_path = "${db.schema}"`, 'SET standard_conforming_strings = on',
      `SELECT c.relname::text, c.relkind::text, c.reltuples::bigint FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = '${db.schema}' AND c.relkind IN ('r', 'p', 'f', 'v', 'm') AND pg_catalog.has_table_privilege(c.oid, 'SELECT') ORDER BY c.relname LIMIT 1001`,
      `SELECT c.relname::text, a.attname::text, pg_catalog.format_type(a.atttypid, NULL)::text, NOT a.attnotnull, EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey)) FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = '${db.schema}' AND c.relkind IN ('r', 'p', 'f', 'v', 'm') AND a.attnum > 0 AND NOT a.attisdropped AND pg_catalog.has_table_privilege(c.oid, 'SELECT') ORDER BY c.relname, a.attnum LIMIT 20001`,
      `SELECT c.relname::text, a.attname::text, rc.relname::text, ra.attname::text FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid = k.conrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace JOIN pg_catalog.pg_class rc ON rc.oid = k.confrelid JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace CROSS JOIN LATERAL unnest(k.conkey, k.confkey) WITH ORDINALITY AS u(num, refnum, ord) JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.num JOIN pg_catalog.pg_attribute ra ON ra.attrelid = k.confrelid AND ra.attnum = u.refnum WHERE k.contype = 'f' AND n.nspname = '${db.schema}' AND rn.nspname = '${db.schema}' ORDER BY c.relname, k.conname, u.ord LIMIT 5001`,
    ];
  for (const statement of list) {
    // GreptimeDB is filled over MySQL, so its PostgreSQL port needs a client of its own.
    const other = db.kind === 'postgres' && db.client === 'mysql';
    try {
      const said = other
        ? docker(['run', '--rm', '-i', '--network', 'host', '-e', `PGPASSWORD=${db.admin[1]}`, 'postgres:18', 'psql', '-h', '127.0.0.1', '-p', String(port), '-U', db.admin[0], '-d', db.db, '-v', 'ON_ERROR_STOP=1', '-At'], statement)
        : run(db.admin, statement);
      out(`PROBE ok  ${short(statement, 110)} -> ${short(said, 200)}`);
    } catch (error) { out(`PROBE ERR ${short(statement, 110)} -> ${short(why(error).replace(/-------------- .* -------------- /, ''), 260)}`); }
  }
}

// ---- the relay that records what the database says ----
const heard = [];
const shapes = new Set();
// A column definition: six length-prefixed strings, then charset, length, type and flags.
function shape(body, statement) {
  let at = 0;
  const strings = Array.from({ length: 6 }, () => { const length = body[at]; const text = body.toString('utf8', at + 1, at + 1 + length); at += 1 + length; return text; });
  const [charset, type, flags] = [body.readUInt16LE(at + 1), body[at + 7], body.readUInt16LE(at + 8)];
  const name = { 1: 'TINY', 3: 'LONG', 8: 'LONGLONG', 15: 'VARCHAR', 246: 'DECIMAL', 252: 'BLOB', 253: 'VAR_STRING', 254: 'STRING' }[type] ?? `type ${type}`;
  shapes.add(`${/FROM information_schema\.(\w+)/.exec(statement)?.[1]}.${strings[4]} ${name}${flags & 32 ? ' UNSIGNED' : ''}${charset === 63 && type >= 249 ? ' binary' : ''}`);
}
const hear = text => { heard.push(short(text, 500)); if (heard.length > 60) heard.shift(); };
function packets(onPacket) {
  let held = Buffer.alloc(0);
  return (chunk, size) => {
    held = Buffer.concat([held, chunk]);
    for (;;) {
      const length = size(held);
      if (length === null || held.length < length) return;
      onPacket(held.subarray(0, length));
      held = held.subarray(length);
    }
  };
}
function relayMysql(client, server) {
  let last = '(connect)';
  let greeted = false;
  const fromServer = packets(packet => {
    const body = Buffer.from(packet.subarray(4));
    if (!greeted) {
      greeted = true;
      if (body[0] === 10) {
        // Takes TLS off the greeting so the statements can be read.
        const at = body.indexOf(0, 1) + 1 + 4 + 8 + 1;
        body.writeUInt16LE(body.readUInt16LE(at) & ~0x0800, at);
      }
    }
    if (body.length > 4 && body.toString('latin1', 0, 4) === '\u0003def' && /information_schema/.test(last)) shape(body, last);
    if (body[0] === 0xff) {
      const state = body[3] === 0x23 ? body.toString('utf8', 4, 9) : '';
      hear(`${short(last, 260)} -> ERROR ${body.readUInt16LE(1)} ${state}: ${body.toString('utf8', state ? 9 : 3)}`);
    }
    client.write(Buffer.concat([packet.subarray(0, 4), body]));
  });
  const fromClient = packets(packet => {
    if (packet[3] === 0 && [0x02, 0x03, 0x16].includes(packet[4])) {
      last = `${{ 2: 'USE', 3: 'QUERY', 22: 'PREPARE' }[packet[4]]} ${packet.toString('utf8', 5)}`;
    } else if (packet[3] === 0 && packet[4] === 0x17) last = `EXECUTE of ${last.replace(/^EXECUTE of /, '')}`;
    server.write(packet);
  });
  const size = held => (held.length < 4 ? null : 4 + held.readUIntLE(0, 3));
  server.on('data', chunk => fromServer(chunk, size));
  client.on('data', chunk => fromClient(chunk, size));
}
function relayPostgres(client, server) {
  let last = '(connect)';
  let started = false;
  const cstring = (buffer, at) => { const end = buffer.indexOf(0, at); return [buffer.toString('utf8', at, end), end + 1]; };
  const fromClient = packets(packet => {
    if (!started) {
      const code = packet.readUInt32BE(4);
      if (code === 80877103 || code === 80877104) { client.write('N'); return; }
      started = true;
    } else if (packet[0] === 0x51) last = `QUERY ${cstring(packet, 5)[0]}`;
    else if (packet[0] === 0x50) { const [, at] = cstring(packet, 5); last = `PREPARE ${cstring(packet, at)[0]}`; }
    else if (packet[0] === 0x42) last = `BIND/EXECUTE of ${last.replace(/^BIND\/EXECUTE of /, '')}`;
    server.write(packet);
  });
  const fromServer = packets(packet => {
    if (packet[0] === 0x45) {
      const fields = {};
      for (let at = 5; at < packet.length && packet[at] !== 0;) { const [value, next] = cstring(packet, at + 1); fields[String.fromCharCode(packet[at])] = value; at = next; }
      hear(`${short(last, 260)} -> ERROR ${fields.C}: ${fields.M}`);
    }
    client.write(packet);
  });
  client.on('data', chunk => fromClient(chunk, held => (started ? (held.length < 5 ? null : 1 + held.readUInt32BE(1)) : (held.length < 4 ? null : held.readUInt32BE(0)))));
  server.on('data', chunk => fromServer(chunk, held => (held.length < 5 ? null : 1 + held.readUInt32BE(1))));
}
createServer(client => {
  const server = createConnection(port, '127.0.0.1');
  server.on('close', () => client.end());
  client.on('close', () => server.end());
  server.on('error', error => { hear(`relay: database side ${error.message}`); client.destroy(); });
  client.on('error', () => server.destroy());
  (db.kind === 'mysql' ? relayMysql : relayPostgres)(client, server);
}).listen(RELAY_PORT, '127.0.0.1');

// ---- MijaScope ----
const [user, password] = db.reader;
const url = p => `postgres://${user}${password ? `:${password}` : ''}@127.0.0.1:${p}/${db.db}`;
docker(['run', '-d', '--name', 'app', '--network', 'host', '-e', 'BIND_ADDR=127.0.0.1:8080', '-e', `PUBLIC_URL=${ORIGIN}`,
  ...(db.kind === 'postgres' ? ['-e', `DB_URL=${url(port)}`, '-e', `DB_RELAY_URL=${url(RELAY_PORT)}`, ...(db.corrections ?? []).flatMap((c, i) => (c.params ? ['-e', `DB_URL_${i}=${url(port)}?${c.params}`] : []))] : []), APP_IMAGE]);
for (let i = 0; ; i += 1) {
  if ((await fetch(`${ORIGIN}/api/v1/health`).catch(() => null))?.ok) break;
  if (i === 200) throw new Error(logsOf('app'));
  await sleep(200);
}

let cookie = '';
async function api(method, path, body) {
  const answer = await fetch(`${ORIGIN}/api/v1${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const set = answer.headers.getSetCookie().find(one => one.startsWith('mijhar_session='));
  if (set) cookie = set.split(';')[0];
  const text = await answer.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { ok: answer.ok, status: answer.status, json, text };
}
const must = async (method, path, body) => {
  const answer = await api(method, path, body);
  if (!answer.ok) throw new Error(`${method} ${path}: HTTP ${answer.status} ${short(answer.text)}`);
  return answer.json;
};
await must('POST', '/auth/setup', { ...ADMIN, name: 'Admin' });

const projectBody = (slug, relay) => ({
  name: relay ? 'Relay' : db.label.replace(/ \(.*/, ''), slug, kind: db.kind, db_name: db.schema,
  env_url_key: db.kind === 'postgres' ? (relay ? 'DB_RELAY_URL' : 'DB_URL') : null,
  connection: db.kind === 'mysql' ? { host: '127.0.0.1', port: relay ? RELAY_PORT : port, user, password: password || null } : null,
  max_connections: 2, max_rows: 5000, max_bytes: 1048576, query_timeout_ms: 10000, is_active: true,
});
let project;
let relay;

// What the database and MijaScope's log said while `replay` ran on the relay.
async function diagnose(replay) {
  try {
    relay ??= await must('POST', '/admin/projects', projectBody('relay', true));
    heard.length = 0;
    shapes.clear();
    await sleep(1100);
    const since = new Date().toISOString();
    const again = await replay(relay.id);
    await sleep(500);
    const log = spawnSync('docker', ['logs', '--since', since, 'app'], { encoding: 'utf8' });
    const warnings = `${log.stdout}${log.stderr}`.replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter(l => /WARN|ERROR|refused|could not/.test(l)).map(l => short(l.replace(/^\S+\s+/, ''), 240));
    const said = [...new Set(heard)].slice(-4);
    return `${said.length ? `; the database said: ${said.join(' || ')}` : `; the database sent no error${shapes.size ? `; column types it sent: ${[...shapes].join(', ')}` : ''}`}${warnings.length ? `; MijaScope log: ${[...new Set(warnings)].slice(-3).join(' | ')}` : ''}${again.ok ? ' (the same request through the relay, without TLS, succeeded)' : ''}`;
  } catch (error) {
    return `; no diagnosis: ${short(error.message)}`;
  }
}
const httpError = answer => `HTTP ${answer.status} ${short(answer.text, 200)}`;
// A request on the database: its answer, or an exception that carries all that is known.
async function ask(method, path, body) {
  const answer = await api(method, path(project.id), body);
  if (answer.ok) return answer.json;
  throw new Error(`${httpError(answer)}${await diagnose(other => api(method, path(other), body))}`);
}
const preview = sql => ask('POST', p => `/projects/${p}/preview-sql`, { sql, filters: [], values: {} });

const verdict = {};
const pass = (step, note = '') => { verdict[step] = 'PASS'; out(`PASS ${step}${note ? ` ${note}` : ''}`); };
const fail = (step, note) => { verdict[step] = 'FAIL'; out(`FAIL ${step} ${note}`); };
async function step(number, body) {
  try { pass(number, await body()); } catch (error) { fail(number, short(error.message, 1500)); }
}

// ---- 1: add the database and test it ----
const STEP = { 1: '1-connect', 2: '2-browser', 3: '3-sql', 4: '4-line', 5: '5-dashboard', 6: '6-writes', 7: '7-builder' };
let connected = false;
{
  const added = await api('POST', '/admin/projects', projectBody('shop', false));
  if (!added.ok) fail(STEP[1], `adding: ${httpError(added)}`);
  else {
    project = added.json;
    const corrections = [...(db.corrections ?? [])];
    const applied = [];
    for (;;) {
      const test = await api('POST', `/admin/projects/${project.id}/test`);
      if (test.ok) { connected = true; pass(STEP[1], applied.length ? `after correction: ${applied.join('; ')}` : ''); break; }
      out(`INFO connection test without ${corrections.length ? 'the next correction' : 'further corrections'}: ${httpError(test)}${await diagnose(other => api('POST', `/admin/projects/${other}/test`))}`);
      const next = corrections.shift();
      if (!next) { fail(STEP[1], `${httpError(test)}${applied.length ? ` (still after: ${applied.join('; ')})` : ''}, see the INFO line above for the database's words`); break; }
      try { for (const statement of next.sql ?? []) admin(statement); } catch (error) { out(`INFO correction "${next.why}" was refused: ${why(error)}`); continue; }
      if (next.params) project = await must('PUT', `/admin/projects/${project.id}`, { ...projectBody('shop', false), env_url_key: `DB_URL_${db.corrections.indexOf(next)}` });
      applied.push(next.why);
    }
  }
}

const cell = value => (value === null ? 'null' : JSON.stringify(value));
const near = (got, cents) => got !== null && got !== '' && Math.abs(Number(got) - cents / 100) < 0.005;
const MONTH_SQL = db.month ?? (db.kind === 'mysql'
  ? `SELECT DATE_FORMAT(${db.column}, '%Y-%m-01') AS month_start, SUM(amount) AS total FROM orders GROUP BY DATE_FORMAT(${db.column}, '%Y-%m-01') ORDER BY month_start`
  : `SELECT CAST(date_trunc('month', ${db.column}) AS date) AS month_start, SUM(amount) AS total FROM orders GROUP BY 1 ORDER BY 1`);
function monthsMatch(result) {
  const got = result.rows.map(r => `${String(r[0]).slice(0, 7)}=${Number(r[1]).toFixed(2)}`);
  const want = [...MONTHS].map(([m, c]) => `${m}=${(c / 100).toFixed(2)}`);
  if (got.join() !== want.join()) throw new Error(`months differ: got ${short(JSON.stringify(result.rows), 400)} want ${short(want.join(' '), 200)}`);
}

let questionSaved = null;
let board = null;
let lineSql = false;
if (connected) {
  // ---- 2: the data browser ----
  const browse = async () => {
    const schema = await ask('GET', p => `/projects/${p}/schema`);
    const table = schema.tables.find(t => t.name.toLowerCase() === 'orders');
    if (!table) throw new Error(`no orders table in ${short(JSON.stringify(schema), 400)}`);
    const columns = table.columns.map(c => `${c.name} ${c.type}${c.primary_key ? ' (key)' : ''}`);
    const names = table.columns.map(c => c.name.toLowerCase());
    const missing = [KEY, db.column, 'amount', 'city', 'paid'].filter(n => !names.includes(n));
    if (missing.length) throw new Error(`columns missing ${missing}: got ${columns.join(', ')}`);
    const extra = names.length - 5;
    const page = await ask('GET', p => `/projects/${p}/tables/${table.name}/rows?page=1&per_page=25`);
    if (page.rows.length !== 25) throw new Error(`the table page has ${page.rows.length} rows, not 25`);
    return `tables: ${schema.tables.map(t => t.name).join(', ')}; columns: ${columns.join(', ')}${extra ? ` (${extra} more than made)` : ''}; first page opens`;
  };
  await step(STEP[2], browse);
  for (const fix of verdict[STEP[2]] === 'FAIL' ? db.browserFix ?? [] : []) {
    if (verdict[STEP[2]] === 'PASS') break;
    const look = label => { if (fix.show) try { out(`INFO ${label}: ${short(admin(fix.show), 200)}`); } catch (error) { out(`INFO ${label}: ${why(error)}`); } };
    look('orders has no row count (t or f) before this correction');
    try { for (const statement of fix.sql) admin(statement); } catch (error) { out(`INFO correction "${fix.why}" was refused: ${why(error)}`); continue; }
    await sleep(10000);
    look('orders has no row count (t or f) after it');
    // A save closes the pool, so the next request opens a new session.
    project = await must('PUT', `/admin/projects/${project.id}`, projectBody('shop', false));
    await step(STEP[2], async () => {
      try { return `after correction: ${fix.why}; ${await browse()}`; } catch (error) { throw new Error(`still after the correction "${fix.why}": ${error.message}`); }
    });
  }

  // ---- 3: plain SQL ----
  await step(STEP[3], async () => {
    const result = await preview(`SELECT ${KEY}, ${db.column}, amount, city, paid FROM orders WHERE ${KEY} <= 8 ORDER BY ${KEY}`);
    const shown = result.rows.slice(0, 7).filter((_, i) => [0, 4, 6].includes(i)).map(r => `[${r.map(cell).join(',')}]`).join(' ');
    const wrong = [];
    ORDERS.slice(0, 8).forEach((o, i) => {
      const r = result.rows[i] ?? [];
      const dayOk = db.column === 'ordered_on' ? r[1] === o.day : new RegExp(`^${o.day}[ T]00:00:00(\\.0+)?(Z|\\+00(:00)?)?$`).test(String(r[1]));
      if (Number(r[0]) !== o.id) wrong.push(`row ${o.id} id ${cell(r[0])}`);
      if (!dayOk) wrong.push(`row ${o.id} date ${cell(r[1])}`);
      if (!near(r[2], o.cents)) wrong.push(`row ${o.id} amount ${cell(r[2])}`);
      if (r[3] !== o.city) wrong.push(`row ${o.id} city ${cell(r[3])}`);
      if (![o.paid, o.paid ? 1 : 0, o.paid ? 't' : 'f'].includes(r[4])) wrong.push(`row ${o.id} paid ${cell(r[4])}`);
    });
    if (result.rows.length !== 8) wrong.push(`${result.rows.length} rows`);
    if (wrong.length) throw new Error(`${wrong.slice(0, 6).join('; ')}; rows 1,5,7: ${shown}`);
    const sum = await preview('SELECT COUNT(*) AS n, SUM(amount) AS total FROM orders');
    if (Number(sum.rows[0][0]) !== 200 || !near(sum.rows[0][1], TOTAL)) throw new Error(`count and sum ${JSON.stringify(sum.rows)}, want 200 and ${(TOTAL / 100).toFixed(2)}`);
    return `rows 1,5,7 as received: ${shown}; SUM ${cell(sum.rows[0][1])}`;
  });

  // ---- 4 and 5: a saved line question on a dashboard ----
  const card = { title: 'Sales by month', chart_type: 'line', x: 'month_start', y: ['total'], sql: MONTH_SQL };
  const saveQuestion = async (folder, { title, chart_type, x, y, sql, builder }) => {
    const body = { folder_id: folder, title, chart_type, project_id: project.id, sql_query: sql, ...(builder && { builder }), visual_config: { x, y, money: [] }, filters: [] };
    const answer = await api('POST', '/admin/questions', body);
    if (!answer.ok) throw new Error(`saving the question: ${httpError(answer)}${await diagnose(other => api('POST', '/admin/questions', { ...body, title: `${title} (relay)`, project_id: other }))}`);
    return answer.json;
  };
  let folder = null;
  try {
    folder = await must('POST', '/admin/folders', { parent_id: null, name: 'Shop', sort_order: 0 });
    const result = await preview(MONTH_SQL);
    monthsMatch(result);
    lineSql = true;
    out(`INFO month query: ${MONTH_SQL}; first row as received [${result.rows[0].map(cell).join(',')}]`);
    questionSaved = await saveQuestion(folder.id, card);
  } catch (error) { fail(STEP[4], short(error.message, 1500)); }

  if (questionSaved) {
    await step(STEP[5], async () => {
      board = await must('POST', '/admin/dashboards', { folder_id: folder.id, title: 'Shop sales', description: '', filters: [] });
      const placed = await must('POST', '/admin/widgets', { dashboard_id: board.id, question_id: questionSaved.id, position: 0, width: 16, height: 2 });
      board.line = placed.id;
      const answer = await api('POST', `/widgets/${placed.id}/run`, { filters: {} });
      if (!answer.ok) throw new Error(`running the card: ${httpError(answer)}`);
      monthsMatch(answer.json);
      return 'the card answers 12 months with the right sums';
    });
  } else fail(STEP[5], 'not reached: no saved question (step 4)');

  // Other cards for the picture. One that fails is only left out.
  if (verdict[STEP[5]] === 'PASS') {
    const extras = [
      { title: 'Orders', chart_type: 'kpi', x: null, y: ['orders'], width: 8, height: 1, sql: 'SELECT COUNT(*) AS orders FROM orders' },
      { title: 'Latest orders', chart_type: 'table', x: 'city', y: ['amount'], width: 8, height: 3, sql: `SELECT ${db.column}, city, amount FROM orders ORDER BY ${KEY} DESC LIMIT 9` },
      { title: 'Sales by city', chart_type: 'bar', x: 'city', y: ['total'], width: 16, height: 2, sql: 'SELECT city, SUM(amount) AS total FROM orders WHERE city IS NOT NULL GROUP BY city ORDER BY total DESC' },
    ];
    for (const [i, extra] of extras.entries()) {
      try {
        await preview(extra.sql);
        const saved = await saveQuestion(folder.id, extra);
        await must('POST', '/admin/widgets', { dashboard_id: board.id, question_id: saved.id, position: i + 1, width: extra.width, height: extra.height });
      } catch (error) { out(`INFO extra card "${extra.title}" left out: ${short(error.message, 700)}`); }
    }
  }

  // ---- 6: writes typed into the SQL editor ----
  await step(STEP[6], async () => {
    const before = count();
    const said = [];
    for (const sql of [oneRow(999, db.column).replace(db.table, 'orders').replace(`1.00${MONEY}`, '1.00'), `DELETE FROM orders WHERE ${KEY} = 1`]) {
      const answer = await api('POST', `/projects/${project.id}/preview-sql`, { sql, filters: [], values: {} });
      if (answer.ok) throw new Error(`${sql.slice(0, 6)} was accepted: ${short(answer.text, 200)}`);
      said.push(`${sql.slice(0, 6)}: ${httpError(answer)}`);
    }
    await sleep(2000);
    for (const statement of db.afterInsert ?? []) admin(statement);
    const after = count();
    if (before !== after) throw new Error(`row count changed from ${before} to ${after}`);
    return `${said.join('; ')}; rows ${before} before and ${after} after`;
  });

}

// ---- the dashboard in a browser: does the line draw, and the picture ----
mkdirSync('results', { recursive: true });
const browser = connected ? await chromium.launch() : null;
async function screen() {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: 'en-US', colorScheme: 'light' });
  const [name, value] = cookie.split(/=(.*)/);
  await context.addCookies([{ name, value, url: ORIGIN }]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  return page;
}
if (board?.line && verdict[STEP[5]] === 'PASS') {
  try {
    const page = await screen();
    await page.goto(`${ORIGIN}/dashboards/${board.id}`, { waitUntil: 'networkidle' });
    const line = page.locator('section[data-card]').filter({ hasText: 'Sales by month' });
    await line.locator('canvas').first().waitFor();
    await sleep(4000);
    await page.screenshot({ path: `results/${id}-dashboard.png` });
    for (const text of await page.locator('section[data-card]').allInnerTexts()) out(`INFO card on screen: ${short(text, 200)}`);
    if (lineSql) pass(STEP[4], 'the month query answers 12 right rows, and its saved question draws a canvas chart of type line on the dashboard');
  } catch (error) {
    fail(STEP[4], `in the browser: ${short(error.message, 500)}`);
  }
} else if (lineSql && !verdict[STEP[4]]) fail(STEP[4], 'the query is right, but no dashboard to draw it on (step 5)');

// ---- 7: the visual builder, clicked as a person would, offered on kind mysql only ----
if (connected && db.kind === 'mysql') {
  // The same question through the builder's preview route, where MijaScope writes the SQL itself.
  try {
    const builder = { version: 1, table: 'orders', joins: [], computed: [], conditions: [], measures: [{ fn: 'sum', column: { table: 'orders', name: 'amount' }, as: 'total' }], breakdowns: [{ column: { table: 'orders', name: db.column }, bucket: 'month', as: 'month_start' }], columns: [], sort: [{ by: { result: 'month_start' }, dir: 'asc' }], limit: null };
    monthsMatch(await ask('POST', p => `/projects/${p}/preview-sql`, { builder, filters: [], values: {} }));
    out('INFO builder preview route (server writes the SQL): 12 right months');
  } catch (error) { out(`INFO builder preview route (server writes the SQL): ${short(error.message, 900)}`); }
  await step(STEP[7], async () => {
    const page = await screen();
    try {
      await page.goto(`${ORIGIN}/questions/new?database=${project.id}`, { waitUntil: 'networkidle' });
      const ready = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Or start from a ready question' }) });
      const starter = ready.getByRole('button', { name: /amount/i }).first();
      await starter.waitFor({ timeout: 15000 });
      const label = (await starter.innerText()).trim();
      await starter.click();
      await page.locator('canvas').first().waitFor();
      await sleep(1500);
      await page.screenshot({ path: `results/${id}-builder.png` });
      await page.getByRole('button', { name: 'Save question', exact: true }).first().click();
      await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
      await page.waitForURL(/\/questions\/\d+$/);
      const saved = await must('GET', `/questions/${page.url().split('/').pop()}`);
      if (!saved.builder) throw new Error('the saved question holds no builder definition');
      const again = await api('POST', `/questions/${saved.id}/run`, { filters: {} });
      if (!again.ok) throw new Error(`running the saved built question: ${httpError(again)}`);
      monthsMatch(again.json);
      return `ready question "${label}" clicked and saved, 12 right months; its SQL: ${short(saved.sql_query, 300)}`;
    } catch (error) {
      await page.screenshot({ path: `results/${id}-builder.png` });
      throw new Error(`${verdict[STEP[2]] === 'FAIL' ? 'the builder starts from the table list, which fails as in step 2; ' : ''}${short(error.message, 120)}; the screen says: ${short(await page.locator('body').innerText(), 500)}`);
    }
  });
}
await browser?.close();

// Were a write ever to pass MijaScope's own check, does the session it opens stop it?
if (connected) {
  const readOnly = db.kind === 'mysql' ? 'SET SESSION TRANSACTION READ ONLY' : 'SET default_transaction_read_only = on';
  const write = oneRow(997, db.column);
  try {
    const before = count();
    try { admin(`${readOnly}; ${write}`); } catch (error) { out(`INFO the database itself refuses a write after "${readOnly}": ${short(why(error), 200)}`); }
    await sleep(1500);
    for (const statement of db.afterInsert ?? []) admin(statement);
    if (count() !== before) {
      out(`INFO after "${readOnly}" the database STILL WRITES: only MijaScope's SQL check and the account's grants stand`);
      try { admin(`DELETE FROM ${db.table} WHERE ${KEY} = 997`); } catch (error) { out(`INFO could not remove that row: ${short(why(error), 200)}`); }
    }
  } catch (error) { out(`INFO the session read-only check did not run: ${short(why(error), 200)}`); }
}

if (verdict[STEP[1]] === 'FAIL' || verdict[STEP[2]] === 'FAIL') probes();
if (db.kind === 'postgres' && (verdict[STEP[1]] === 'FAIL' || db.corrections?.some(c => c.params))) {
  const seen = spawnSync('bash', ['-c', `echo | timeout 20 openssl s_client -starttls postgres -connect 127.0.0.1:${port} 2>/dev/null | openssl x509 -noout -text | grep -E 'Version:|Signature Algorithm|Issuer:|Subject:|X509v3' | head -8`], { encoding: 'utf8' });
  out(`INFO the server's TLS certificate: ${short(seen.stdout) || 'none offered'}`);
}

for (const number of Object.values(STEP)) {
  if (verdict[number]) continue;
  if (number === STEP[7] && db.kind !== 'mysql') out(`N/A  ${number} MijaScope ${APP_IMAGE.split(':')[1]} offers the builder on MySQL and MariaDB only`);
  else out(`FAIL ${number} not reached: no connection (step 1)`);
}
const fields = db.kind === 'mysql'
  ? `kind mysql, host, port ${port}, user ${user}, password ${password ? 'the account\'s' : '(none)'}, database ${db.schema}`
  : `kind postgres, URL variable postgres://${user}${password ? ':PASSWORD' : ''}@HOST:${port}/${db.db}, schema ${db.schema}`;
out(`INFO fields: ${fields}`);
writeFileSync(`results/${id}.txt`, `${lines.join('\n')}\n`);
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${db.label}\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
console.log('---- MijaScope log ----');
console.log(logsOf('app', 60));
exit(0);
