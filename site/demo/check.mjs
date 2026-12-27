// Exercise the actual worker emitted by Vite. No browser, server, or remote requests.
import { strict as assert } from 'node:assert';
import { readdirSync } from 'node:fs';

const assets = new URL('../../site-demo/assets/', import.meta.url);
const workers = readdirSync(assets).filter(f => /^engine-[\w-]+\.js$/.test(f));
assert.equal(workers.length, 1);
let reply;
globalThis.self = { postMessage(data) { reply = data; } };
await import(new URL(workers[0], assets));
function run(sql, tables) {
  reply = undefined;
  self.onmessage({ data: { id: 1, sql, tables } });
  assert.equal(reply.id, 1);
  return reply;
}

assert.deepEqual(run('SELECT city, SUM(amount) FROM orders GROUP BY city', [
  "CREATE TABLE orders(city TEXT, amount INTEGER);INSERT INTO orders VALUES ('مكة',7),('مكة',11);",
]).result.rows, [['مكة', 18]]);
for (const blocked of ['UPDATE orders SET amount=0', 'DROP TABLE orders', 'SELECT 1; SELECT 2',
  'PRAGMA table_info(orders)', "ATTACH ':memory:' AS second"]) {
  assert.equal(run(blocked).error, 'sql_unsupported');
}
assert.deepEqual(run('SELECT SUM(amount) FROM orders').result.rows, [[18]]);
assert.equal(run('WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM n) SELECT max(x) FROM n').error, 'query_timeout');
assert.equal(run('SELECT 1').result.rows[0][0], 1);
console.log('Bundled SQLite worker passed the read-only and budget checks');
