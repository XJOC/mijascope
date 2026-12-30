// Builds a MijaScope dashboard over the history of a Dolt database and takes
// pictures of it. All data is generated; names and addresses are made up.
//
// It starts Dolt and MijaScope in Docker, makes a `shop` database with a few
// months of commits, creates the dashboard through MijaScope's HTTP API, and
// saves the pictures into ./picture. It needs Linux (host networking), Docker,
// Node.js 22, and the ports 3307 and 8080 free:
//
//   npm install playwright@1
//   npx playwright install --with-deps chromium
//   node dolt-picture.mjs          # removes its two containers when done
//   KEEP=1 node dolt-picture.mjs   # leaves them running so you can look around
//
// The passwords below are throwaway values for this local demo.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const ROOT = { user: 'root', password: 'sample-root' };
const READER = { user: 'reader', password: 'sample-read' };
const ADMIN = { email: 'admin@example.com', password: 'generated-admin-word' };
const ORIGIN = 'http://127.0.0.1:8080';
const DB_PORT = 3307;
const [DB, APP] = ['dolt-picture-db', 'dolt-picture-mijascope'];

const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
process.on('exit', () => { if (!env.KEEP) for (const name of [DB, APP]) try { docker(['rm', '-f', '-v', name]); } catch { /* never started */ } });
docker(['run', '-d', '--name', DB, '-p', `127.0.0.1:${DB_PORT}:3306`, '-e', `DOLT_ROOT_PASSWORD=${ROOT.password}`, '-e', 'DOLT_ROOT_HOST=%', 'dolthub/dolt-sql-server:2.9.1']);
const client = (sql, db = 'shop') =>
  docker(['run', '--rm', '-i', '--network', 'host', 'mariadb:11.8', 'mariadb', '--skip-ssl', '-h127.0.0.1', `-P${DB_PORT}`, `-u${ROOT.user}`, `-p${ROOT.password}`, '-N', '-B', ...(db ? [db] : [])], sql);
for (let i = 0; ; i += 1) {
  try { client('SELECT 1', ''); break; } catch (error) { if (i === 60) throw error; await sleep(2000); }
}

const PEOPLE = { nora: 'Nora Price <nora@example.com>', sam: 'Sam Stock <sam@example.com>', lina: 'Lina Buyer <lina@example.com>' };
// One commit per step, dated and signed, so the history looks like real work.
const commit = (day, who, message, changes) => {
  const at = `${day}T09:00:00`;
  client(`SET @@dolt_committer_date = '${at}'; ${changes} CALL dolt_commit('-Am', '${message}', '--date', '${at}', '--author', '${PEOPLE[who]}');`);
};
const NAMES = ['Desk lamp', 'Office chair', 'Notebook pack', 'Water bottle', 'Backpack', 'Keyboard', 'Monitor stand', 'Headphones', 'Coffee mug', 'Wall clock', 'Plant pot', 'USB hub'];
const PRICES = [24, 119, 8, 14, 45, 39, 32, 59, 9, 22, 12, 27];
const reprice = (factor, ids) => `UPDATE products SET price = ROUND(price * ${factor}, 2) WHERE id IN (${ids.join(',')});`;
const restock = k => `UPDATE stock SET units = 20 + MOD(units * 7 + ${k}, 180) WHERE product_id IN (${1 + (k % 12)}, ${1 + ((k + 5) % 12)});`;
const all = NAMES.map((_, i) => i + 1);

client('CREATE DATABASE shop;', '');
commit('2026-10-05', 'nora', 'open the price list',
  `CREATE TABLE products (id INT PRIMARY KEY, name VARCHAR(60) NOT NULL, price DECIMAL(10,2) NOT NULL); INSERT INTO products VALUES ${NAMES.map((n, i) => `(${i + 1}, '${n}', ${PRICES[i]})`).join(', ')};`);
commit('2026-10-07', 'sam', 'first stock count',
  `CREATE TABLE stock (product_id INT PRIMARY KEY, units INT NOT NULL); INSERT INTO stock VALUES ${all.map(i => `(${i}, ${30 + i * 11})`).join(', ')};`);
// [date, author, message, price factor, product ids]; no ids means a stock count.
const steps = [
  ['10-09', 'sam'], ['10-12', 'nora', 'supplier raises lighting', 1.08, [1, 10]], ['10-14', 'sam'],
  ['10-19', 'nora', 'autumn price review', 1.04, all], ['10-21', 'sam'], ['10-26', 'lina', 'new chair contract', 1.12, [2]],
  ['10-28', 'sam'], ['11-02', 'nora', 'kitchen items up', 1.1, [4, 9, 11]], ['11-04', 'sam'], ['11-09', 'lina', 'electronics cost up', 1.09, [6, 8, 12]],
  ['11-11', 'sam'], ['11-16', 'nora', 'round up small items', 1.06, [3, 9, 11]], ['11-20', 'lina', 'sale week starts', 0.82, [2, 5, 7, 8]],
  ['11-23', 'sam'], ['11-27', 'nora', 'deeper sale on audio', 0.75, [8]], ['11-30', 'sam'], ['12-02', 'lina', 'sale week ends', 1.22, [2, 5, 7]],
  ['12-04', 'nora', 'audio back to list', 1.6, [8]], ['12-07', 'sam'], ['12-09', 'nora', 'freight surcharge', 1.05, all], ['12-11', 'sam'],
  ['12-14', 'lina', 'cheaper bottle supplier', 0.88, [4]], ['12-16', 'sam'], ['12-18', 'nora', 'holiday bundle prices', 0.93, [1, 9, 10, 11]],
  ['12-21', 'sam'], ['12-23', 'lina', 'keyboard model change', 1.15, [6]], ['12-24', 'sam'], ['12-26', 'nora', 'end the holiday prices', 1.075, [1, 9, 10, 11]],
  ['12-28', 'lina', 'new year price list', 1.03, all],
];
steps.forEach(([day, who, message, factor, ids], k) => commit(`2026-${day}`, who, ids ? message : 'stock count', ids ? reprice(factor, ids) : restock(k)));
client(`CREATE USER '${READER.user}'@'%' IDENTIFIED BY '${READER.password}'; GRANT SELECT ON shop.* TO '${READER.user}'@'%';`, '');
console.log(client('SELECT dolt_version()'), client('SELECT date, committer, message FROM dolt_log ORDER BY date'));

docker(['run', '-d', '--name', APP, '--network', 'host', '-e', 'BIND_ADDR=127.0.0.1:8080', '-e', `PUBLIC_URL=${ORIGIN}`, 'ghcr.io/xjoc/mijhar:v2.20.2']);
for (let i = 0; ; i += 1) {
  if ((await fetch(`${ORIGIN}/api/v1/health`).catch(() => null))?.ok) break;
  if (i === 100) throw new Error(docker(['logs', APP]));
  await sleep(200);
}

let cookie = '';
async function ask(method, path, body) {
  const answer = await fetch(`${ORIGIN}/api/v1${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const set = answer.headers.getSetCookie().find(one => one.startsWith('mijhar_session='));
  if (set) cookie = set.split(';')[0];
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text} ${body?.sql ?? ''}\n${docker(['logs', APP]).slice(-1500)}`);
  return text ? JSON.parse(text) : null;
}
await ask('POST', '/auth/setup', { ...ADMIN, name: 'Admin' });
const project = await ask('POST', '/admin/projects', { name: 'Shop', slug: 'shop', kind: 'mysql', db_name: 'shop', env_url_key: null, connection: { host: '127.0.0.1', port: DB_PORT, ...READER }, max_connections: 2, max_rows: 5000, max_bytes: 1048576, query_timeout_ms: 10000, is_active: true });
const folder = await ask('POST', '/admin/folders', { parent_id: null, name: 'Shop', sort_order: 0 });
const board = await ask('POST', '/admin/dashboards', { folder_id: folder.id, title: 'Price list history', description: '', filters: [] });

// Position order fills a 24-column board: line and number on top, table on the
// right, authors under the line.
const cards = [
  { title: 'Average price after each commit', chart_type: 'line', width: 16, height: 2, x: 'Date', y: ['Average price'],
    sql_query: 'SELECT DATE(commit_date) AS `Date`, ROUND(AVG(price), 2) AS `Average price` FROM dolt_history_products GROUP BY commit_hash, commit_date ORDER BY commit_date' },
  { title: 'Price changes on record', chart_type: 'kpi', width: 8, height: 1, x: null, y: ['Price changes'],
    sql_query: "SELECT COUNT(*) AS `Price changes` FROM dolt_diff_products WHERE diff_type = 'modified' AND from_price <> to_price" },
  { title: 'Biggest price changes', chart_type: 'table', width: 8, height: 3, x: 'Product', y: ['Change %'],
    sql_query: "SELECT to_name AS `Product`, from_price AS `Before`, to_price AS `After`, ROUND((to_price - from_price) * 100 / from_price, 1) AS `Change %` FROM dolt_diff_products WHERE diff_type = 'modified' AND from_price <> to_price ORDER BY ABS((to_price - from_price) / from_price) DESC, to_commit_date DESC LIMIT 8" },
  { title: 'Commits by author', chart_type: 'bar', width: 16, height: 2, x: 'Author', y: ['Commits'],
    sql_query: "SELECT committer AS `Author`, COUNT(*) AS `Commits` FROM dolt_log WHERE email IN ('nora@example.com', 'sam@example.com', 'lina@example.com') GROUP BY committer ORDER BY `Commits` DESC" },
];
for (const [position, { x, y, ...card }] of cards.entries()) {
  const run = await ask('POST', `/projects/${project.id}/preview-sql`, { sql: card.sql_query, filters: [], values: {} });
  console.log(card.title, JSON.stringify(run.rows));
  await ask('POST', '/admin/widgets', { ...card, dashboard_id: board.id, position, project_id: project.id, visual_config: { x, y, money: [] } });
}

mkdirSync('picture', { recursive: true });
const browser = await chromium.launch();
const [name, value] = cookie.split(/=(.*)/);
const slugs = ['average-price', 'price-changes', 'biggest-changes', 'commits-by-author'];
// The whole dashboard, then each card on its own.
for (const theme of ['light', 'dark']) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, locale: 'en-US', colorScheme: theme });
  await context.addCookies([{ name, value, url: ORIGIN }]);
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/dashboards/${board.id}`, { waitUntil: 'networkidle' });
  await sleep(3000);
  await page.screenshot({ path: `picture/dashboard-${theme}.png` });
  for (const [i, card] of cards.entries()) {
    const cell = page.locator('section[data-card]').filter({ hasText: card.title });
    await cell.screenshot({ path: `picture/card-${slugs[i]}-${theme}.png` });
  }
  console.log(theme, (await page.innerText('body')).replace(/\n+/g, ' | '));
  await context.close();
  // The same dashboard as a phone shows it.
  const phone = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'en-US', colorScheme: theme });
  await phone.addCookies([{ name, value, url: ORIGIN }]);
  const small = await phone.newPage();
  await small.goto(`${ORIGIN}/dashboards/${board.id}`, { waitUntil: 'networkidle' });
  await sleep(3000);
  await small.screenshot({ path: `picture/phone-${theme}.png` });
  await phone.close();
}
await browser.close();
if (env.KEEP) console.log(`Open ${ORIGIN} and sign in as ${ADMIN.email} with ${ADMIN.password}`);
