// Deploys the image the way the Railway template does, then does what a new
// user does: creates the admin in the browser, connects a database, opens a
// dashboard, gets a new container, and signs in again.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const ORIGIN = 'https://mijascope.test';
const IMAGE = 'ghcr.io/xjoc/mijhar:latest';
const DATA = '/srv/mijascope-data';
const word = () => `Try-${randomBytes(12).toString('hex')}-1a`;
const ADMIN = { email: 'admin@example.com', name: 'Test Admin', password: word() };
const ROOT = word(), READER = word();
const ORDERS = 4321;

const run = (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const say = line => console.log(line);
let failed = 0;
const check = (what, ok, seen = '') => { say(`${ok ? 'ok  ' : 'FAIL'} ${what}${seen === '' ? '' : ` (${seen})`}`); if (!ok) failed += 1; };

mkdirSync('shots', { recursive: true });
run('docker', 'network', 'create', 'railway');

// Without RAILWAY_RUN_UID=0 the image keeps its own user, who cannot write here.
run('sudo', 'install', '-d', '-o', 'root', '-g', 'root', '-m', '0755', DATA);
const plain = spawnSync('docker', ['run', '--rm', '-v', `${DATA}:/var/lib/mijhar`, '-e', `PUBLIC_URL=${ORIGIN}`, IMAGE], { encoding: 'utf8', timeout: 60_000 });
say(`the image's own user on a folder root owns: exit ${plain.status}, ${(plain.stderr + plain.stdout).trim().split('\n').at(-1)}`);

function deploy() {
  const started = Date.now();
  run('docker', 'run', '-d', '--name', 'app', '--network', 'railway', '--user', '0', '--cpus', '1',
    '--memory', '512m', '--memory-swap', '512m', '-v', `${DATA}:/var/lib/mijhar`, '-e', `PUBLIC_URL=${ORIGIN}`,
    // What ${{Postgres.DATABASE_URL}} becomes on Railway.
    '-e', `SALES_DB_URL=postgresql://postgres:${ROOT}@pg:5432/railway`, IMAGE);
  return started;
}
async function healthy(request, started) {
  for (;;) {
    try { if ((await request.get(`${ORIGIN}/api/v1/health`)).ok()) return ((Date.now() - started) / 1000).toFixed(2); } catch { /* not up yet */ }
    if (Date.now() - started > 60_000) throw new Error(`no answer: ${logs()}`);
    await sleep(50);
  }
}
const logs = () => { const said = spawnSync('docker', ['logs', 'app'], { encoding: 'utf8' }); return said.stdout + said.stderr; };
const stats = () => run('docker', 'stats', '--no-stream', '--format', '{{.MemUsage}}', 'app');

run('docker', 'run', '-d', '--name', 'edge', '--network', 'railway', '-p', '443:443', 'caddy:2',
  'caddy', 'reverse-proxy', '--from', ORIGIN, '--to', 'app:8080', '--internal-certs');
run('docker', 'run', '-d', '--name', 'mysql', '--network', 'railway', '-e', `MYSQL_ROOT_PASSWORD=${ROOT}`, '-e', 'MYSQL_DATABASE=shop', 'mysql:9');
run('docker', 'run', '-d', '--name', 'pg', '--network', 'railway', '-v', 'pgdata:/var/lib/postgresql/data', '-e', `POSTGRES_PASSWORD=${ROOT}`,
  '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_DB=railway', '-e', 'PGDATA=/var/lib/postgresql/data/pgdata', 'ghcr.io/railwayapp-templates/postgres-ssl:17');
const postgres = sql => execFileSync('docker', ['exec', '-i', 'pg', 'psql', '-U', 'postgres', '-d', 'railway', '-v', 'ON_ERROR_STOP=1', '-qtA'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const mysql = sql => execFileSync('docker', ['exec', '-i', '-e', `MYSQL_PWD=${ROOT}`, 'mysql', 'mysql', '-uroot', '-h127.0.0.1', 'shop'], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
for (const end = Date.now() + 120_000; ; await sleep(1000)) { try { mysql('SELECT 1'); break; } catch (error) { if (Date.now() > end) throw error; } }
mysql(`CREATE TABLE orders (id INT PRIMARY KEY AUTO_INCREMENT, amount DECIMAL(10,2));
SET SESSION cte_max_recursion_depth = 10000;
INSERT INTO orders (amount) WITH RECURSIVE n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < ${ORDERS}) SELECT i % 90 + 0.5 FROM n;
CREATE USER 'reader'@'%' IDENTIFIED BY '${READER}'; GRANT SELECT ON shop.* TO 'reader'@'%';`);

for (const end = Date.now() + 120_000; ; await sleep(1000)) { try { postgres('SELECT 1'); await sleep(3000); postgres('SELECT 1'); break; } catch (error) { if (Date.now() > end) throw error; } }
postgres('CREATE TABLE signups AS SELECT i AS id FROM generate_series(1, 8765) i;');
say(`Railway's PostgreSQL image: ${postgres('SHOW server_version').trim()}, ssl ${postgres('SHOW ssl').trim()}`);

const browser = await chromium.launch();
const open = () => browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 860 }, locale: 'en-US' });
let context = await open();
say(`first start: ${await healthy(context.request, deploy())} s`);
await sleep(20_000);
say(`memory with nobody signed in: ${stats()}`);

const page = await context.newPage();
await page.goto(`${ORIGIN}/`);
await page.locator('input[name=name]').fill(ADMIN.name);
await page.locator('input[name=email]').fill(ADMIN.email);
await page.locator('input[name=password]').fill(ADMIN.password);
await page.screenshot({ path: 'shots/1-setup.png' });
await page.getByRole('button', { name: 'Create admin account' }).click();
await page.waitForURL(url => !/setup|login/.test(url.pathname), { timeout: 20_000 });
await page.waitForLoadState('networkidle');
await page.screenshot({ path: 'shots/2-signed-in.png' });
const me = await context.request.get(`${ORIGIN}/api/v1/auth/me`);
check('the browser created the admin and is signed in', me.ok() && (await me.json()).email === ADMIN.email, `${me.status()}`);
const cookie = (await context.cookies()).find(c => /sess/i.test(c.name));
check('the session cookie travels over https only', cookie?.secure === true, cookie?.name ?? 'none');

const post = async (path, data) => {
  const answer = await context.request.post(`${ORIGIN}/api/v1${path}`, { data, headers: { origin: ORIGIN } });
  if (!answer.ok()) throw new Error(`${path}: ${answer.status()} ${await answer.text()}`);
  return answer.json();
};
const project = await post('/admin/projects', {
  name: 'Shop', slug: 'shop', kind: 'mysql', env_url_key: null, db_name: 'shop',
  connection: { host: 'mysql', port: 3306, user: 'reader', password: READER },
  max_connections: 3, max_rows: 5000, max_bytes: 8 * 1024 * 1024, query_timeout_ms: 10000, is_active: true,
});
const folder = await post('/admin/folders', { parent_id: null, name: 'Sales', sort_order: 0 });
const board = await post('/admin/dashboards', { folder_id: folder.id, title: 'Shop sales', description: '', filters: [] });
await post('/admin/widgets', {
  dashboard_id: board.id, project_id: project.id, title: 'Orders', chart_type: 'kpi', sql_query: 'SELECT COUNT(*) AS orders FROM orders',
  visual_config: { x: null, y: [] }, position: 0, width: 12, height: 1, tab_id: null, body: null, rows_sql: null, builder: null,
});
const shows = async (p, shot) => {
  await p.goto(`${ORIGIN}/dashboards/${board.id}`);
  const seen = await p.getByText('4,321').first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
  await p.screenshot({ path: shot });
  return seen;
};
check('the dashboard shows the 4,321 orders of the database', await shows(page, 'shots/3-dashboard.png'));
const second = await post('/admin/projects', {
  name: 'Accounts', slug: 'accounts', kind: 'postgres', env_url_key: 'SALES_DB_URL', db_name: 'public', connection: null,
  max_connections: 3, max_rows: 5000, max_bytes: 8 * 1024 * 1024, query_timeout_ms: 10000, is_active: true,
});
await post('/admin/widgets', {
  dashboard_id: board.id, project_id: second.id, title: 'Sign-ups', chart_type: 'kpi', sql_query: 'SELECT COUNT(*) AS signups FROM signups',
  visual_config: { x: null, y: [] }, position: 1, width: 12, height: 1, tab_id: null, body: null, rows_sql: null, builder: null,
});
await page.reload();
check('a PostgreSQL card shows its 8,765 rows through the variable', await page.getByText('8,765').first().waitFor({ timeout: 20_000 }).then(() => true, () => false));
await page.screenshot({ path: 'shots/3-both-databases.png' });
say(`memory after that: ${stats()}`);

// Railway replaces the container on every deploy and keeps only the volume.
run('docker', 'rm', '-f', 'app');
say(`start of the new container: ${await healthy(context.request, deploy())} s`);
check('the same browser is still signed in after the new container', await shows(page, 'shots/4-after-redeploy.png'));
await context.close();
context = await open();
const again = await context.newPage();
await again.goto(`${ORIGIN}/`);
await again.locator('input[type=email], input[name=email]').first().fill(ADMIN.email);
await again.locator('input[type=password]').first().fill(ADMIN.password);
await again.keyboard.press('Enter');
await again.waitForURL(url => !/setup|login/.test(url.pathname), { timeout: 20_000 }).catch(() => {});
check('a new browser signs in with the password and sees the dashboard', await shows(again, 'shots/5-new-browser.png'));
const warnings = logs().split('\n').filter(l => /WARN|ERROR/.test(l));
check('no warning or error in the log', warnings.length === 0, warnings.slice(0, 3).join(' | '));
await browser.close();
process.exitCode = failed ? 1 : 0;
