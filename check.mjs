// Takes a running GLPI (docker compose project "glpi"), creates the reading
// account from reader.sql, starts the published MijaScope, imports glpi.json
// through the screens and checks every card against its own queries and GLPI's.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const ORIGIN = 'http://127.0.0.1:8080';
const IMAGE = 'ghcr.io/xjoc/mijhar:v2.20.2';
const CLIENT = process.env.DB_CLIENT;
const ROOT = process.env.DB_ROOT;
// "native": the database is the machine's own server and MijaScope shares its network.
const NATIVE = process.env.MODE === 'native';
// Set when the workflow already made the reading account with a stranger's commands.
const MADE = process.env.READER_PASSWORD;
const READER = MADE || `Read-${randomBytes(12).toString('hex')}-1a`;
const ADMIN = { name: 'Test Admin', email: 'admin@example.com', password: `Try-${randomBytes(12).toString('hex')}-1a` };

let failed = 0;
const say = (line) => console.log(line);
const check = (what, ok, seen = '') => { say(`${ok ? 'ok  ' : 'FAIL'} ${what}${seen === '' ? '' : ` (${seen})`}`); if (!ok) failed += 1; };
const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64e6 }).trim();
const compose = (args, input) => docker(['compose', ...args], input);
const sql = (query, user = 'root', password = ROOT) =>
{
  const args = [`-u${user}`, '-h127.0.0.1', '--default-character-set=utf8mb4', '-N', '-B', 'glpi'];
  if (!NATIVE) return compose(['exec', '-T', '-e', `MYSQL_PWD=${password}`, 'db', CLIENT, ...args], query);
  return execFileSync(CLIENT, args, { input: query, env: { ...process.env, MYSQL_PWD: password }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64e6 }).trim();
};
const table = (query) => { const out = sql(query); return out === '' ? [] : out.split('\n').map((line) => line.split('\t')); };
const one = (query) => table(query)[0][0];
const php = (script, ...args) => docker([...(NATIVE ? ['exec'] : ['compose', 'exec', '-T']), '-u', 'www-data', 'glpi', 'php', `/tmp/glpi-check/${script}`, ...args]).split('\n').at(-1);

mkdirSync('out', { recursive: true });
say(`database ${one('SELECT VERSION()')}, time zone ${one('SELECT @@global.time_zone')} / ${one('SELECT @@system_time_zone')}`);
if (!MADE) sql(readFileSync('reader.sql', 'utf8').replace('change-this-password', READER));
const NETWORK = NATIVE ? ['--network', 'host', '-e', 'BIND_ADDR=127.0.0.1:8080'] : ['--network', 'glpi_default', '-p', '127.0.0.1:8080:8080'];
docker(['run', '-d', '--name', 'mijascope', '--restart', 'unless-stopped', ...NETWORK, '-v', 'mijascope-data:/var/lib/mijhar', IMAGE]);
const healthy = async () => {
  for (let i = 0; i < 200; i += 1) {
    if ((await fetch(`${ORIGIN}/api/v1/health`).catch(() => null))?.ok) return;
    await sleep(200);
  }
  throw new Error(docker(['logs', 'mijascope']));
};
await healthy();

if (NATIVE) {
  const answers = (host, port) => new Promise((done) => {
    const socket = connect({ host, port });
    const end = (seen) => { socket.destroy(); done(seen); };
    socket.setTimeout(3000, () => end('timeout'));
    socket.on('connect', () => end('open'));
    socket.on('error', (error) => end(error.code));
  });
  say(execFileSync('sudo', ['ss', '-ltnp'], { encoding: 'utf8' }).split('\n').filter((l) => /:(8080|3306) /.test(l)).join('\n'));
  check('port 8080 answers on 127.0.0.1', (await answers('127.0.0.1', 8080)) === 'open');
  const others = Object.values(networkInterfaces()).flat().map((a) => a.address).filter((a) => a !== '127.0.0.1' && !a.startsWith('fe80'));
  for (const address of others) {
    const seen = await answers(address, 8080);
    check(`port 8080 does not answer on ${address}`, seen !== 'open', seen);
  }
  // Control: GLPI listens on every address, so the same probe must find it.
  const outside = others.find((a) => a.includes('.'));
  check(`the same probe finds GLPI's port 80 on ${outside}`, (await answers(outside, 80)) === 'open');
}

// ---- what a person does on the screens ----
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: 'en-US' });
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const shot = (name, full = false) => page.screenshot({ path: `out/${name}.png`, fullPage: full });
let dashboardId;
try {
  await page.goto(ORIGIN);
  await page.locator('input[name=name]').fill(ADMIN.name);
  await page.locator('input[name=email]').fill(ADMIN.email);
  await page.locator('input[name=password]').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Create admin account' }).click();
  await page.waitForURL((url) => !/setup|login/.test(url.pathname));
  await page.waitForLoadState('networkidle');
  await page.getByRole('link', { name: 'Add database' }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('GLPI');
  await page.getByLabel('Host', { exact: true }).fill(NATIVE ? '127.0.0.1' : 'db');
  await page.getByLabel('Port', { exact: true }).fill('3306');
  await page.getByLabel('User', { exact: true }).fill('mijascope');
  await page.getByLabel('Password', { exact: true }).fill(READER);
  await page.getByLabel('Database name', { exact: true }).fill('glpi');
  await shot('step-database');
  await page.getByRole('button', { name: 'Add database' }).click();
  await page.getByText('the connection works').waitFor();
  check('MijaScope connects with the limited account', true);

  // Which card, if any, does this release refuse? One draft of one card each.
  const whole = JSON.parse(readFileSync('glpi.json', 'utf8'));
  for (const question of whole.questions) {
    const alone = {
      ...whole, dashboard: { ...whole.dashboard, folder_id: 1 }, questions: [{ ...question, folder_id: 1, project_id: 1 }],
      placements: [{ ...whole.placements.find((p) => p.question_ref === question.ref), position: 0 }],
    };
    const answer = await context.request.post(`${ORIGIN}/api/v1/admin/drafts/preview`, { data: alone, headers: { origin: ORIGIN } });
    check(`the draft preview accepts the card "${question.ref}"`, answer.ok(), `${answer.status()}`);
  }
  await page.goto(ORIGIN);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Import a dashboard draft' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles('glpi.json');
  const folder = dialog.getByLabel('Folder');
  const folders = await folder.locator('option').allTextContents();
  say(`folders offered: ${folders.join(' | ')}`);
  await folder.selectOption({ index: 1 });
  const database = dialog.getByLabel('Database', { exact: true });
  say(`databases offered: ${(await database.locator('option').allTextContents()).join(' | ')}`);
  await database.selectOption({ index: 1 });
  await shot('step-import');
  await dialog.getByRole('button', { name: 'Preview draft' }).click();
  await page.getByText('Review dashboard and questions').waitFor();
  for (const summary of await page.locator('dialog summary, [role=dialog] summary').all()) await summary.click();
  await shot('step-review');
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await page.waitForURL(/\/dashboards\/\d+/);
  dashboardId = Number(page.url().match(/dashboards\/(\d+)/)[1]);
  check('the draft imports through the screens', true, `dashboard ${dashboardId}`);
} catch (error) {
  await shot('failed-step', true);
  say(await page.innerText('body'));
  throw error;
}

const api = async (method, path, data) => {
  const answer = await context.request.fetch(`${ORIGIN}/api/v1${path}`, { method, data, headers: { origin: ORIGIN } });
  const text = await answer.text();
  if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${text}`);
  return JSON.parse(text);
};
const draft = JSON.parse(readFileSync('glpi.json', 'utf8'));
const widgets = (await api('GET', `/dashboards/${dashboardId}`)).widgets;
const cards = new Map(draft.questions.map((q) => [q.ref, widgets.find((w) => w.title === q.title).id]));
const run = async (values) => {
  const filters = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, [value]]));
  const results = {};
  for (const question of draft.questions) {
    const wanted = Object.fromEntries(Object.entries(filters).filter(([key]) => question.filters.some((f) => f.name === key)));
    const started = Date.now();
    try {
      const answer = await api('POST', `/widgets/${cards.get(question.ref)}/run`, { filters: wanted });
      results[question.ref] = { rows: answer.rows, truncated: answer.truncated, ms: Date.now() - started };
    } catch (error) {
      results[question.ref] = { error: error.message, ms: Date.now() - started };
    }
  }
  return results;
};

const day = (ago) => new Date(Date.now() - ago * 86400e3).toISOString().slice(0, 10);
const plus = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);
const monday = (date) => plus(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
const SCENARIOS = {
  'no filters': {},
  'preset last 90 days': { start: '@day:89', end: '@day:0' },
  'start and end': { start: day(150), end: day(60) },
  'start only': { start: day(30) },
  'end only': { end: day(100) },
  'inside this week': { start: day(1), end: day(0) },
  'entity': { entity: 'North Branch' },
  'entity by full name': { entity: 'Root entity > North Branch > Warehouse' },
  'all three': { start: day(120), end: day(10), entity: 'North Branch' },
  'unknown entity': { entity: 'No such entity' },
};

// ---- can a draft of this release carry default dates? ----
{
  const folderId = (await api('GET', `/dashboards/${dashboardId}`)).folder_id;
  for (const [name, onQuestions] of [['on the dashboard filter only', false], ['on the dashboard and question filters', true]]) {
    const probe = JSON.parse(readFileSync('glpi.json', 'utf8'));
    const dated = (f) => (f.name === 'start' ? { ...f, default_values: ['@day:89'], range_to: 'end' } : f.name === 'end' ? { ...f, default_values: ['@day:0'] } : f);
    const plain = (f) => (f.name === 'start' ? { ...f, range_to: 'end' } : f);
    probe.dashboard = { ...probe.dashboard, folder_id: folderId, filters: probe.dashboard.filters.map(dated) };
    probe.questions = probe.questions.map((q) => ({ ...q, folder_id: folderId, project_id: 1, filters: q.filters.map(onQuestions ? dated : plain) }));
    const answer = await context.request.post(`${ORIGIN}/api/v1/admin/drafts/preview`, { data: probe, headers: { origin: ORIGIN } });
    say(`draft with default dates ${name}: ${answer.status()} ${(await answer.text()).slice(0, 120)}`);
  }
}

// ---- an empty helpdesk: nothing may break ----
for (const [name, values] of [['no filters', {}], ['all three', SCENARIOS['all three']]]) {
  const results = await run(values);
  const errors = Object.entries(results).filter(([, r]) => r.error);
  check(`empty GLPI, ${name}: no card shows an error`, errors.length === 0, errors.map(([ref, r]) => `${ref}: ${r.error}`).join(' | '));
  say(`empty GLPI, ${name}: ${Object.entries(results).map(([ref, r]) => `${ref}=${JSON.stringify(r.rows?.length > 3 ? `${r.rows.length} rows` : r.rows)}`).join(' ')}`);
}
await page.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
await sleep(3000);
await shot('empty-install', true);

// ---- six months of work, made by GLPI ----
say(`seeded by GLPI: ${php('seed.php')}`);
// GLPI 10 leaves "Root entity" out of a child entity's full name; take the name as stored.
const WAREHOUSE = one('SELECT completename FROM glpi_entities WHERE name = "Warehouse"').replaceAll('&#62;', '>');
SCENARIOS['entity by full name'] = { entity: WAREHOUSE };
say(`full name of the child entity: ${WAREHOUSE}`);
say(`states: ${table('SELECT CONCAT(status, IF(is_deleted, "d", "")), COUNT(*) FROM glpi_tickets GROUP BY 1 ORDER BY 1').map((r) => r.join(':')).join(' ')}`);
say(`GLPI's own columns: ${table(`SELECT SUM(waiting_duration > 0), SUM(solve_delay_stat > 0), SUM(time_to_resolve IS NOT NULL),
  SUM(solvedate < date), SUM(solvedate > NOW() OR date > NOW()), SUM(status IN (5,6) AND solvedate IS NULL),
  SUM(solvedate IS NOT NULL AND solve_delay_stat <> GREATEST(0, TIMESTAMPDIFF(SECOND, date, solvedate) - waiting_duration))
  FROM glpi_tickets`)[0].join(' ')} (waited, with solve delay, with deadline, solved before opened, in the future, solved without date, delay not matching)`);
docker(['restart', 'mijascope']);
await healthy();

// ---- the same figures, asked from the database in another way ----
const decoded = (text) => text.replaceAll('&#62;', '>').replaceAll('&#60;', '<').replaceAll('&#38;', '&');
const decodedKeys = (object) => Object.fromEntries(Object.entries(object).map(([k, v]) => [decoded(k), v]));
const STATUS = { 1: 'New', 10: 'Approval', 2: 'Processing (assigned)', 3: 'Processing (planned)', 4: 'Pending' };
const PRIORITY = { 6: 'Major', 5: 'Very high', 4: 'High', 3: 'Medium', 2: 'Low', 1: 'Very low' };
// Read after the seed; the names are compared as a person reads them.
const users = new Map(table('SELECT id, COALESCE(NULLIF(TRIM(CONCAT(IFNULL(realname,""), " ", IFNULL(firstname,""))), ""), name) FROM glpi_users').map(([id, n]) => [id, decoded(n)]));
const categories = new Map(table('SELECT id, completename FROM glpi_itilcategories').map(([id, n]) => [id, decoded(n)]));
const entities = table('SELECT id, name, completename FROM glpi_entities').map((row) => row.map(decoded));
// Relative words are what the screen's ready-made periods send.
const resolve = (value) => (value?.startsWith('@day:') ? day(Number(value.slice(5))) : value);
// With no dates chosen a card covers all time: the seeded data starts this year.
const period = (values) => ({ first: resolve(values.start) ?? '2000-01-01', end: resolve(values.end) ?? day(0) });
// The weekly chart: at most 26 weeks, without the running week when the period reaches beyond it.
const chartSpan = ({ first, end }) => {
  const next = end >= day(0) && first < monday(day(0)) ? monday(day(0)) : plus(end, 1);
  const early = plus(monday(plus(next, -1)), -175);
  return { from: first > early ? first : early, next };
};
const sorted = (pairs, limit) => pairs.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
function expected(values) {
  const { first, end } = period(values);
  let where = 'is_deleted <> 1';
  if (values.entity) {
    const roots = entities.filter(([, name, full]) => name === values.entity || full === values.entity).map(([, , full]) => full);
    const ids = entities.filter(([, , full]) => roots.some((r) => full === r || full.startsWith(`${r} > `))).map(([id]) => id);
    where += ` AND entities_id IN (${ids.join(',') || 'NULL'})`;
  }
  const open = `${where} AND status NOT IN (5, 6)`;
  const opened = `${where} AND DATE(date) BETWEEN '${first}' AND '${end}'`;
  const solved = `${where} AND status BETWEEN 5 AND 6 AND DATE(solvedate) BETWEEN '${first}' AND '${end}'`;
  const perDay = (column, filter) => table(`SELECT DATE(${column}), COUNT(*) FROM glpi_tickets WHERE ${filter} GROUP BY 1`);
  const weeks = new Map();
  const { from, next } = chartSpan({ first, end });
  for (let week = monday(from); week < next; week = plus(week, 7)) weeks.set(week, [0, 0]);
  [perDay('date', opened), perDay('solvedate', solved)].forEach((rows, i) => rows.forEach(([d, n]) => { if (d >= from && d < next) weeks.get(monday(d))[i] += Number(n); }));
  const assigned = table('SELECT tickets_id, users_id FROM glpi_tickets_users WHERE type = 2');
  const grouped = new Set(table('SELECT tickets_id FROM glpi_groups_tickets WHERE type = 2').map(([id]) => id));
  const techs = new Map();
  for (const [id, late] of table(`SELECT id, IFNULL(status <> 4 AND time_to_resolve < NOW(), 0) FROM glpi_tickets WHERE ${open}`)) {
    const who = assigned.filter(([ticket]) => ticket === id).map(([, user]) => users.get(user));
    for (const name of who.length ? who : [grouped.has(id) ? 'Group only' : 'Unassigned']) {
      const [count, overdue] = techs.get(name) ?? [0, 0];
      techs.set(name, [count + 1, overdue + Number(late)]);
    }
  }
  const ranked = sorted(table(`SELECT itilcategories_id, COUNT(*) FROM glpi_tickets WHERE ${opened} GROUP BY 1`)
    .map(([id, n]) => [categories.get(id) ?? 'No category', Number(n)]), Infinity);
  const rest = ranked.slice(7).reduce((sum, [, n]) => sum + n, 0);
  const rate = one(`SELECT IFNULL(ROUND(100 * AVG(IF(time_to_resolve >= solvedate, 1, 0)), 1), 'NULL') FROM glpi_tickets WHERE ${solved} AND time_to_resolve IS NOT NULL`);
  return {
    open: [[Number(one(`SELECT COUNT(*) FROM glpi_tickets WHERE ${open}`))]],
    opened: [[Number(one(`SELECT COUNT(*) FROM glpi_tickets WHERE ${opened}`))]],
    solved: [[Number(one(`SELECT COUNT(*) FROM glpi_tickets WHERE ${solved}`))]],
    on_time: rate === 'NULL' ? [] : [[Number(rate)]],
    trend: [...weeks].map(([week, [o, s]]) => [week, o, s]),
    status: [1, 10, 2, 3, 4].map((s) => [STATUS[s], Number(one(`SELECT COUNT(*) FROM glpi_tickets WHERE ${where} AND status = ${s}`))]).filter(([, n]) => n),
    priority: [6, 5, 4, 3, 2, 1].map((p) => [PRIORITY[p], Number(one(`SELECT COUNT(*) FROM glpi_tickets WHERE ${open} AND priority = ${p}`))]).filter(([, n]) => n),
    technician: [...techs].sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0])).map(([name, both]) => [name, ...both]),
    category: [...ranked.slice(0, 7), ...(ranked.length > 7 ? [['Other categories', rest]] : [])],
    late: table(`SELECT id, FLOOR(TIMESTAMPDIFF(SECOND, time_to_resolve, NOW()) / 86400) FROM glpi_tickets
      WHERE ${where} AND status NOT IN (4, 5, 6) AND solvedate IS NULL AND time_to_resolve < NOW() ORDER BY time_to_resolve, id LIMIT 50`)
      .map(([id, days]) => [Number(id), Number(days)]),
  };
}
const number = (cell) => (typeof cell === 'string' && /^-?\d+(\.\d+)?$/.test(cell) ? Number(cell) : cell);
const shape = (ref, rows) => rows.map((row) => (ref === 'late' ? row.slice(0, 2) : row).map(number));
const short = (value) => { const text = JSON.stringify(value); return text.length > 420 ? `${text.slice(0, 420)}... (${value.length} rows)` : text; };
const nonzero = (object) => Object.fromEntries(Object.entries(object).filter(([, n]) => n));

for (const [name, values] of Object.entries(SCENARIOS)) {
  say(`\n== ${name} ${JSON.stringify(values)}`);
  const results = await run(values);
  const want = expected(values);
  for (const [ref, wanted] of Object.entries(want)) {
    const got = results[ref].error ? results[ref].error : shape(ref, results[ref].rows);
    check(`${name}: ${ref} equals the separate query`, JSON.stringify(got) === JSON.stringify(wanted),
      JSON.stringify(got) === JSON.stringify(wanted) ? short(wanted) : `MijaScope ${short(got)} query ${short(wanted)}`);
  }
  if (values.entity?.includes('>')) continue;
  if (values.entity === 'No such entity') continue;
  const { first, end } = period(values);
  const glpi = JSON.parse(php('figures.php', first, plus(end, 1), values.entity ?? '', chartSpan({ first, end }).from, chartSpan({ first, end }).next));
  glpi.technician = decodedKeys(glpi.technician);
  glpi.category = decodedKeys(glpi.category);
  const cell = (ref) => number(results[ref].rows[0]?.[0] ?? null);
  const map = (ref) => Object.fromEntries(results[ref].rows.map((r) => [r[0], number(r[1])]));
  const same = (what, ours, theirs) => check(`${name}: ${what} equals GLPI ${glpi.version}`, JSON.stringify(ours) === JSON.stringify(theirs),
    JSON.stringify(ours) === JSON.stringify(theirs) ? short(theirs) : `MijaScope ${short(ours)} GLPI ${short(theirs)}`);
  const keys = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));
  same('open tickets (search)', cell('open'), glpi.open);
  same('open tickets ("Not solved" card)', cell('open'), glpi.open_card);
  same('late tickets (search "Time to resolve exceeded")', results.late.rows.map((r) => number(r[0])).sort((a, b) => a - b),
    glpi.late.sort((a, b) => a - b).slice(0, 50));
  same('late tickets ("Late tickets" card)', glpi.late.length, glpi.late_card);
  same('opened', cell('opened'), glpi.opened);
  same('solved', cell('solved'), glpi.solved);
  same('solved on time %', cell('on_time'), glpi.solved_due ? Math.round(1000 * (glpi.solved_due - glpi.solved_late) / glpi.solved_due) / 10 : null);
  same('by status', keys(map('status')), keys(nonzero(glpi.status)));
  same('by priority', keys(map('priority')), keys(nonzero(glpi.priority)));
  const people = Object.fromEntries(results.technician.rows.filter((r) => !['Unassigned', 'Group only'].includes(r[0]))
    .map((r) => [r[0], [number(r[1]), number(r[2])]]));
  same('by technician (open, late)', keys(people), keys(Object.fromEntries(Object.entries(glpi.technician).filter(([, [n]]) => n))));
  const named = results.category.rows.filter((r) => !['No category', 'Other categories'].includes(r[0]));
  same('by category', keys(Object.fromEntries(named.map((r) => [r[0], number(r[1])]))),
    keys(Object.fromEntries(named.map((r) => [r[0], glpi.category[r[0]]]))));
  same('per week', results.trend.rows.map((r) => [r[0], number(r[1]), number(r[2])]), Object.entries(glpi.weeks).map(([w, [o, s]]) => [w, o, s]));
}
// The file as first handed over, run straight on the database with the same values.
const before = JSON.parse(readFileSync('glpi-before.json', 'utf8'));
const literal = (text) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`;
const render = (template, values) => template
  .replace(/\[\[([\s\S]*?)\]\]/g, (_, block) => ([...block.matchAll(/\{\{(\w+)\}\}/g)].every(([, n]) => values[n] !== undefined) ? block : ''))
  .replace(/\{\{(\w+)\}\}/g, (_, n) => literal(resolve(values[n])));
const cells = (rows) => JSON.stringify((rows ?? []).map((row) => row.map(number)));
const old = (ref, values) => table(render(before.questions.find((q) => q.ref === ref).sql_query, values));
for (const [name, values] of Object.entries(SCENARIOS)) {
  const results = await run(values);
  const differ = draft.questions.map((q) => q.ref).filter((ref) => cells(old(ref, values)) !== cells(results[ref].rows));
  check(`${name}: the first file and the new file give the same rows in all ${draft.questions.length} cards`, differ.length === 0, differ.join(' '));
}

const base = await run({});
say(`\nfigures with no filters: ${JSON.stringify(Object.fromEntries(Object.entries(base).map(([ref, r]) => [ref, r.rows?.slice(0, 12)])))}`);

// ---- the account cannot read what the cards do not use ----
for (const query of ['SELECT password FROM glpi_users LIMIT 1', 'SELECT * FROM glpi_users LIMIT 1', 'SELECT personal_token, api_token FROM glpi_users LIMIT 1',
  'SELECT content FROM glpi_tickets LIMIT 1', 'SELECT content FROM glpi_itilfollowups LIMIT 1', 'SELECT alternative_email FROM glpi_tickets_users LIMIT 1',
  'UPDATE glpi_tickets SET status = 6']) {
  let refused = '';
  try { sql(query, 'mijascope', READER); } catch (error) { refused = String(error.stderr).trim().split('\n').at(-1); }
  check(`refused: ${query}`, refused !== '', refused);
}

// ---- filtering by hand ----
await page.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
const card = (title) => page.locator('section[data-card]').filter({ has: page.getByText(title, { exact: true }) });
const shows = async (title, value) => {
  await sleep(2500);
  const text = (await card(title).innerText()).replace(/\n/g, ' ');
  check(`on the screen "${title}" shows ${value}`, new RegExp(`(^|\\D)${value}(\\D|$)`).test(text), text);
};
await shows('Tickets opened', expected({}).opened[0][0]);
await shot('all-time', true);
await page.locator('button[aria-haspopup=dialog]').filter({ hasText: 'Period' }).click();
await shot('period-menu');
await page.getByRole('radio', { name: /^Last 90 days/ }).click();
await page.waitForLoadState('networkidle');
await shows('Tickets opened', expected(SCENARIOS['preset last 90 days']).opened[0][0]);
const picked = page.url();
say(`address after picking the period: ${picked.replace(ORIGIN, '')}`);
await page.getByLabel('Entity (name or full name)').fill('North Branch');
await page.getByRole('button', { name: 'Apply', exact: true }).click();
await page.waitForLoadState('networkidle');
await shows('Open tickets now', expected({ entity: 'North Branch' }).open[0][0]);
await shows('Tickets opened', expected({ ...SCENARIOS['preset last 90 days'], entity: 'North Branch' }).opened[0][0]);
await shot('filtered', true);

// ---- pictures ----
for (const theme of ['light', 'dark']) {
  for (const [kind, options] of [['', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 }],
    ['phone-', { viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }]]) {
    const view = await browser.newContext({ ...options, locale: 'en-US', colorScheme: theme, storageState: await context.storageState() });
    const tab = await view.newPage();
    await tab.goto(picked, { waitUntil: 'networkidle' });
    await sleep(3500);
    await tab.screenshot({ path: `out/glpi-${kind}${theme}.png` });
    const alerts = await tab.locator('section[data-card] [role=alert]').count();
    check(`${kind || 'desktop '}${theme}: no card shows an error`, alerts === 0, alerts);
    // The page scrolls inside itself, so a tall window shows all of it.
    await tab.setViewportSize({ width: options.viewport.width, height: kind ? 3600 : 1700 });
    await sleep(2500);
    await tab.screenshot({ path: `out/full-${kind}${theme}.png`, scale: 'css' });
    await view.close();
  }
}

// ---- names with & < > ----
{
  const north = await run({ entity: 'North Branch' });
  const store = await run({ entity: WAREHOUSE });
  const top = String((await run({})).late.rows[0][0]);
  say(`stored by GLPI after renaming: ${php('names.php', top)}`);
  // A fresh start empties MijaScope's cache of results.
  docker(['restart', 'mijascope']);
  await healthy();
  const NEW = 'North & South <1>';
  const all = await run({});
  const renamed = await run({ entity: NEW });
  const full = await run({ entity: WAREHOUSE.replace('North Branch', NEW) });
  const coded = (results) => Object.entries(results).filter(([, r]) => r.error || /&#\d+;/.test(JSON.stringify(r.rows))).map(([ref, r]) => `${ref}${r.error ? ` ${r.error}` : ''}`);
  check('names with & < >: no card shows an HTML code', coded(all).length + coded(renamed).length === 0, [...coded(all), ...coded(renamed)].join(' '));
  for (const ref of ['open', 'opened', 'solved', 'on_time', 'status', 'priority', 'trend']) {
    check(`names with & < >: typing the entity's new name gives the same "${ref}"`, cells(renamed[ref].rows) === cells(north[ref].rows), short(renamed[ref].rows ?? renamed[ref].error));
  }
  check('names with & < >: the full name of its child entity works', cells(full.opened.rows) === cells(store.opened.rows) && Number(full.opened.rows?.[0][0]) > 0, short(full.opened.rows ?? full.opened.error));
  check('names with & < >: category, title and technician read as typed',
    all.category.rows.some((r) => r[0].startsWith('Hardware & <Parts> > ')) && all.late.rows[0][2] === 'Mail & <calendar>'
    && all.technician.rows.some((r) => r[0] === 'Okafor & Daughters Lena'), short([all.category.rows[0], all.late.rows[0], all.technician.rows[0]]));
  const wrong = ['category', 'technician', 'late'].filter((ref) => /&#\d+;/.test(JSON.stringify(old(ref, {}))));
  say(`first file on these names: cards showing HTML codes: ${wrong.join(' ') || 'none'}; "opened" for the entity typed as "${NEW}": ${old('opened', { entity: NEW })[0][0]} (new file ${renamed.opened.rows?.[0][0]})`);
  php('names.php', 'back');
  docker(['restart', 'mijascope']);
  await healthy();
}

// ---- a large helpdesk: half a million tickets ----
const deeper = `SET SESSION ${CLIENT === 'mysql' ? 'cte_max_recursion_depth' : 'max_recursive_iterations'} = 5000;`;
sql(`${deeper}
CREATE TABLE seq (n INT PRIMARY KEY);
INSERT INTO seq WITH RECURSIVE s AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM s WHERE n < 1140) SELECT n FROM s;`);
sql(`INSERT INTO glpi_tickets (id, entities_id, name, content, date, solvedate, closedate, status, priority, itilcategories_id, time_to_resolve, is_deleted)
SELECT t.id + s.n * 1000, t.entities_id, t.name, t.content, t.date - INTERVAL (s.n * 37 % 1800) DAY,
  IF(s.n % 40 = 0, t.solvedate, COALESCE(t.solvedate, t.date + INTERVAL 1 DAY)) - INTERVAL (s.n * 37 % 1800) DAY,
  NULL, IF(s.n % 40 = 0, t.status, 6), t.priority, t.itilcategories_id, t.time_to_resolve - INTERVAL (s.n * 37 % 1800) DAY, t.is_deleted
FROM glpi_tickets AS t CROSS JOIN seq AS s WHERE t.id < 1000;
INSERT INTO glpi_tickets_users (tickets_id, users_id, type) SELECT a.tickets_id + s.n * 1000, a.users_id, a.type FROM glpi_tickets_users AS a CROSS JOIN seq AS s WHERE a.tickets_id < 1000;
INSERT INTO glpi_groups_tickets (tickets_id, groups_id, type) SELECT g.tickets_id + s.n * 1000, g.groups_id, g.type FROM glpi_groups_tickets AS g CROSS JOIN seq AS s WHERE g.tickets_id < 1000;
DROP TABLE seq;
ANALYZE TABLE glpi_tickets, glpi_tickets_users, glpi_groups_tickets;`);
say(`\nlarge: ${table('SELECT (SELECT COUNT(*) FROM glpi_tickets), (SELECT COUNT(*) FROM glpi_tickets_users), (SELECT COUNT(*) FROM glpi_groups_tickets), (SELECT COUNT(*) FROM glpi_tickets WHERE status < 5)')[0].join(' ')} (tickets, people links, group links, open)`);
docker(['restart', 'mijascope']);
await healthy();
for (const [name, values] of [['no filters', {}], ['last 90 days', SCENARIOS['preset last 90 days']], ['entity', { entity: 'North Branch' }], ['all three', SCENARIOS['all three']]]) {
  const results = await run(values);
  say(`large, ${name}: ${Object.entries(results).map(([ref, r]) => `${ref} ${r.error ? `ERROR ${r.error}` : `${r.ms} ms`}`).join(', ')}`);
  const slow = Object.entries(results).filter(([, r]) => r.error || r.ms > 2000);
  const seen = slow.map(([ref, r]) => `${ref} ${r.error ?? `${r.ms} ms`}`).join(', ');
  // With no period the cards read every ticket: the time is reported, only an error fails.
  if (!values.start) check(`large, ${name}: no card fails`, slow.every(([, r]) => !r.error), seen);
  else check(`large, ${name}: every card under 2 seconds`, slow.length === 0, seen);
}
await page.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
await sleep(4000);
await shot('large', true);
say(docker(['stats', '--no-stream', '--format', 'MijaScope memory {{.MemUsage}}', 'mijascope']));
await browser.close();
say(failed ? `${failed} checks failed` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
