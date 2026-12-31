// Takes a running Snipe-IT (its own compose file, project "snipe-it") with the
// reading account already made from reader.sql. Sets Snipe-IT up, imports
// snipeit.json into the published MijaScope through the screens, fills Snipe-IT
// through its API and checks every card against separate queries and Snipe-IT's API.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { SNIPE, client, seed } from './seed.mjs';

const ORIGIN = 'http://127.0.0.1:8080';
const IMAGE = 'ghcr.io/xjoc/mijhar:v2.20.2';
const ROOT = env.MYSQL_ROOT_PASSWORD;
const READER = env.READER_PASSWORD;
const random = () => `Try-${randomBytes(12).toString('hex')}-1a`;
const ADMIN = { name: 'Test Admin', email: 'admin@example.com', password: random() };
const OWNER = { password: random() };

let failed = 0;
const say = (line) => console.log(line);
const check = (what, ok, seen = '') => { say(`${ok ? 'ok  ' : 'FAIL'} ${what}${seen === '' ? '' : ` (${seen})`}`); if (!ok) failed += 1; };
const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 256e6 }).trim();
const compose = (args, input) => docker(['compose', ...args], input);
const sql = (query, user = 'root', password = ROOT) => compose(['exec', '-T', '-e', `MYSQL_PWD=${password}`, 'db', 'mariadb', `-u${user}`, '-h127.0.0.1',
  '--default-character-set=utf8mb4', '-N', '-B', 'snipeit'], query);
const table = (query) => { const out = sql(query); return out === '' ? [] : out.split('\n').map((line) => line.split('\t')); };
const short = (value) => { const text = JSON.stringify(value) ?? 'undefined'; return text.length > 300 ? `${text.slice(0, 300)}... (${value.length})` : text; };
const number = (cell) => (typeof cell === 'string' && /^-?\d+(\.\d+)?$/.test(cell) ? Number(cell) : cell);
const cells = (rows) => (rows ?? []).map((row) => row.map(number));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const compare = (what, ours, theirs) => check(what, same(ours, theirs), same(ours, theirs) ? short(theirs) : `MijaScope ${short(ours)} other ${short(theirs)}`);

mkdirSync('out', { recursive: true });
say(`database ${sql('SELECT VERSION()')}, time zone ${sql('SELECT @@global.time_zone')} / ${sql('SELECT @@system_time_zone')}`);
say(`images: ${compose(['images']).replace(/\n/g, ' | ')}`);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: 'en-US' });
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const shot = (name, full = false) => page.screenshot({ path: `out/${name}.png`, fullPage: full });
const fail = async (error) => { await shot('failed-step', true); say(`at ${page.url()}\n${(await page.innerText('body')).slice(0, 1500)}`); throw error; };

// ---- Snipe-IT's own first-run screens ----
try {
  await page.goto(`${SNIPE}/setup`);
  await shot('snipe-setup');
  await page.locator('button.btn-primary').click();
  await page.locator('a.btn-primary').click();
  for (const [name, value] of Object.entries({ site_name: 'Invented Assets', first_name: 'Test', last_name: 'Owner', email: 'owner@example.com',
    username: 'owner', password: OWNER.password, password_confirmation: OWNER.password, default_currency: 'EUR' })) {
    await page.locator(`input[name=${name}]`).fill(value);
  }
  await page.locator('button.btn-primary').click();
  await page.waitForURL((url) => !/setup\/user/.test(url.pathname));
  await page.waitForLoadState('networkidle');
  check('Snipe-IT is set up through its own screens', sql('SELECT default_currency FROM settings') === 'EUR', page.url());
} catch (error) { await fail(error); }

// ---- MijaScope ----
docker(['run', '-d', '--name', 'mijascope', '--restart', 'unless-stopped', '--network', 'snipe-it_default', '-p', '127.0.0.1:8080:8080', '-v', 'mijascope-data:/var/lib/mijhar', IMAGE]);
const healthy = async () => {
  for (let i = 0; i < 200; i += 1) {
    if ((await fetch(`${ORIGIN}/api/v1/health`).catch(() => null))?.ok) return;
    await sleep(200);
  }
  throw new Error(docker(['logs', 'mijascope']));
};
await healthy();
const api = async (method, path, data) => {
  const answer = await context.request.fetch(`${ORIGIN}/api/v1${path}`, { method, data, headers: { origin: ORIGIN } });
  const text = await answer.text();
  if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${text}`);
  return text ? JSON.parse(text) : null;
};
const draft = JSON.parse(readFileSync('snipeit.json', 'utf8'));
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
  for (const [label, value] of [['Name', 'Snipe-IT'], ['Host', 'db'], ['Port', '3306'], ['Database name', 'snipeit'], ['User', 'mijascope'], ['Password', READER]]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await shot('step-database');
  await page.getByRole('button', { name: 'Add database' }).click();
  await page.getByText('the connection works').waitFor();
  check('MijaScope connects with the limited account', true);
  for (const question of draft.questions) {
    const alone = {
      ...draft, dashboard: { ...draft.dashboard, folder_id: 1 }, questions: [{ ...question, folder_id: 1, project_id: 1 }],
      placements: [{ ...draft.placements.find((p) => p.question_ref === question.ref), position: 0 }],
    };
    const answer = await context.request.post(`${ORIGIN}/api/v1/admin/drafts/preview`, { data: alone, headers: { origin: ORIGIN } });
    check(`the draft preview accepts the card "${question.ref}"`, answer.ok(), `${answer.status()}${answer.ok() ? '' : ` ${await answer.text()}`}`);
  }
  await page.goto(ORIGIN);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Import a dashboard draft' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles('snipeit.json');
  await dialog.getByLabel('Folder').selectOption({ index: 1 });
  await dialog.getByLabel('Database', { exact: true }).selectOption({ index: 1 });
  await shot('step-import');
  await dialog.getByRole('button', { name: 'Preview draft' }).click();
  await page.getByText('Review dashboard and questions').waitFor();
  for (const summary of await page.locator('dialog summary, [role=dialog] summary').all()) await summary.click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await page.waitForURL(/\/dashboards\/\d+/);
  dashboardId = Number(page.url().match(/dashboards\/(\d+)/)[1]);
  check('the draft imports through the screens', true, `dashboard ${dashboardId}`);
} catch (error) { await fail(error); }

const widgets = (await api('GET', `/dashboards/${dashboardId}`)).widgets;
const cards = new Map(draft.questions.map((q) => [q.ref, widgets.find((w) => w.title === q.title).id]));
const run = async (values) => {
  const results = {};
  for (const question of draft.questions) {
    const wanted = Object.fromEntries(Object.entries(values).filter(([key]) => question.filters.some((f) => f.name === key)).map(([k, v]) => [k, [v]]));
    const started = Date.now();
    try {
      const answer = await api('POST', `/widgets/${cards.get(question.ref)}/run`, { filters: wanted });
      results[question.ref] = { rows: answer.rows, ms: Date.now() - started };
    } catch (error) {
      results[question.ref] = { error: error.message, ms: Date.now() - started };
    }
  }
  return results;
};

// ---- an empty Snipe-IT: nothing may break ----
for (const [name, values] of [['no filters', {}], ['every filter', { start: '@day:89', end: '@day:0', company: 'Nobody' }]]) {
  const results = await run(values);
  const errors = Object.entries(results).filter(([, r]) => r.error);
  check(`empty Snipe-IT, ${name}: no card shows an error`, errors.length === 0, errors.map(([ref, r]) => `${ref}: ${r.error}`).join(' | '));
  say(`empty Snipe-IT, ${name}: ${Object.entries(results).map(([ref, r]) => `${ref}=${short(r.rows)}`).join(' ')}`);
}
await page.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
await sleep(3000);
await shot('empty-install', true);

// ---- data, made by Snipe-IT ----
const token = compose(['exec', '-T', '-u', 'docker', 'app', 'php', '/var/www/html/artisan', 'snipeit:make-api-key', '--user_id=1', '--name=seed', '--key-only']).split('\n').at(-1).trim();
const seededFrom = Date.now();
say(`seeded through Snipe-IT's API: ${JSON.stringify(await seed(token))} in ${Math.round((Date.now() - seededFrom) / 1000)} s`);
docker(['restart', 'mijascope']);
await healthy();

// ---- the same figures, worked out another way ----
const day = (ago) => new Date(Date.now() - ago * 86400e3).toISOString().slice(0, 10);
const TODAY = day(0);
const plus = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);
const gap = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400e3);
const addMonths = (date, months) => {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
};
const resolve = (value) => (value?.startsWith('@day:') ? day(Number(value.slice(5))) : value);
const top = (map) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const count = (list, key) => list.reduce((map, item) => map.set(key(item), (map.get(key(item)) ?? 0) + 1), new Map());
const folded = (ranked) => [...ranked.slice(0, 7), ...(ranked.length > 7 ? [['Other categories', ranked.slice(7).reduce((s, [, n]) => s + n, 0)]] : [])];
const monthly = (dates, values) => {
  const first = resolve(values.start) ?? '1970-01-02';
  const end = resolve(values.end) ?? TODAY;
  const thisMonth = `${TODAY.slice(0, 7)}-01`;
  const next = end >= TODAY && first < thisMonth ? thisMonth : plus(end, 1);
  const month = (d) => `${d.slice(0, 7)}-01`;
  const early = addMonths(month(plus(next, -1)), -11);
  const from = first > early ? first : early;
  const rows = [];
  for (let m = month(from); m < next; m = addMonths(m, 1)) rows.push([m.slice(0, 7), dates.filter((d) => d >= from && d < next && month(d) === m).length]);
  return rows;
};

const byId = (query) => new Map(table(query).map((row) => [row[0], row.slice(1)]));
const read = () => ({
  assets: table(`SELECT id, asset_tag, IFNULL(NULLIF(name,''),'-'), IFNULL(model_id,0), IFNULL(status_id,0), assigned_to IS NOT NULL, IFNULL(purchase_date,'-'),
    IFNULL(purchase_cost,'-'), IFNULL(warranty_months,0), IFNULL(DATE(next_audit_date),'-'), IFNULL(location_id,0), IFNULL(company_id,0), IFNULL(archived,0), deleted_at IS NOT NULL FROM assets`)
    .map(([id, tag, name, model, status, out, bought, cost, months, audit, location, company, archived, deleted]) =>
      ({ id: Number(id), tag, name, model, status, out: out === '1', bought, cost, months: Number(months), audit, location, company, archived: archived === '1', deleted: deleted === '1' })),
  labels: byId('SELECT id, name, deployable, pending, archived FROM status_labels WHERE deleted_at IS NULL'),
  models: byId('SELECT id, name, IFNULL(category_id,0) FROM models'),
  categories: byId('SELECT id, name FROM categories'),
  locations: byId("SELECT id, name, IFNULL(NULLIF(currency,''),'-') FROM locations"),
  companies: byId('SELECT name, id FROM companies'),
  licences: table(`SELECT l.name, l.seats, IFNULL(l.company_id,0), IFNULL(l.expiration_date,'-'), IFNULL(l.termination_date,'-'),
    (SELECT COUNT(*) FROM license_seats t WHERE t.license_id = l.id AND t.deleted_at IS NULL AND t.assigned_to IS NULL AND t.asset_id IS NULL AND t.unreassignable_seat = 0)
    FROM licenses l WHERE l.deleted_at IS NULL`),
  checkouts: table("SELECT item_id, DATE(action_date) FROM action_logs WHERE action_type = 'checkout' AND item_type = 'App\\\\Models\\\\Asset' AND deleted_at IS NULL"),
});

function expected(data, values) {
  const company = values.company === undefined ? undefined : (data.companies.get(values.company)?.[0] ?? 'none');
  const mine = (c) => company === undefined || c === company;
  const live = data.assets.filter((a) => !a.deleted && mine(a.company));
  const label = (a) => { const l = data.labels.get(a.status); return l && { name: l[0], deployable: l[1] === '1', pending: l[2] === '1', archived: l[3] === '1' }; };
  const item = (a) => (a.name !== '-' ? a.name : data.models.get(a.model)?.[0] ?? 'No name');
  const place = (a) => data.locations.get(a.location)?.[0] ?? 'No location';
  const currency = (a) => { const own = data.locations.get(a.location)?.[1]; return own && own !== '-' ? own : 'EUR'; };
  const warranty = live.filter((a) => label(a) && !label(a).archived && a.months > 0 && a.bought !== '-')
    .map((a) => ({ a, ends: addMonths(a.bought, a.months) })).filter(({ ends }) => ends >= TODAY && ends <= plus(TODAY, 90))
    .sort((x, y) => x.ends.localeCompare(y.ends) || x.a.id - y.a.id);
  const audits = live.filter((a) => label(a) && !label(a).archived && !a.archived && a.audit !== '-' && a.audit < TODAY)
    .sort((x, y) => x.audit.localeCompare(y.audit) || x.id - y.id);
  const money = new Map();
  for (const a of kept.filter((x) => x.cost !== '-')) {
    const [n, cents] = money.get(currency(a)) ?? [0, 0];
    money.set(currency(a), [n + 1, cents + Math.round(Number(a.cost) * 100)]);
  }
  const kept = live.filter((a) => label(a) && !label(a).archived);
  const companyOf = new Map(data.assets.map((a) => [String(a.id), a.company]));
  return {
    total: [[kept.length]],
    out: [[live.filter((a) => a.out).length]],
    ready: [[live.filter((a) => !a.out && label(a)?.deployable && !label(a).pending && !label(a).archived).length]],
    held: [[live.filter((a) => label(a) && !label(a).deployable && !label(a).archived).length]],
    warranty: warranty.slice(0, 100).map(({ a, ends }) => [a.tag, item(a), place(a), ends, gap(TODAY, ends)]),
    audits: audits.slice(0, 100).map((a) => [a.tag, item(a), place(a), a.audit, gap(a.audit, TODAY)]),
    status: top(count(live, (a) => label(a)?.name ?? 'No status')),
    category: folded(top(count(kept, (a) => data.categories.get(data.models.get(a.model)?.[1])?.[0] ?? 'No category'))),
    value: [...money].sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0])).map(([c, [n, cents]]) => [c, n, cents / 100]),
    checkouts: monthly(data.checkouts.filter(([id]) => mine(companyOf.get(id))).map(([, d]) => d), values),
    licences: data.licences.filter(([, seats, c, expires, ends, free]) => mine(c) && (expires === '-' || expires > TODAY) && (ends === '-' || ends > TODAY) && Number(free) <= Number(seats) * 0.1)
      .map(([name, seats, , , , free]) => [name, Number(seats), Number(free)]).sort((a, b) => a[2] - b[2] || a[0].localeCompare(b[0])),
  };
}

// ---- what Snipe-IT itself reports ----
const snipe = client(token);
const all = async (path) => {
  const rows = [];
  for (;;) {
    // Without a unique sort key Snipe-IT's pages overlap when rows share a created_at.
    const answer = await snipe('GET', `${path}${path.includes('?') ? '&' : '?'}sort=id&order=asc&limit=500&offset=${rows.length}`);
    rows.push(...answer.rows);
    if (rows.length >= answer.total || answer.rows.length === 0) {
      const ids = rows.map((r) => r.id).filter((id) => id !== undefined);
      if (new Set(ids).size !== ids.length) throw new Error(`${path}: Snipe-IT's pages repeat rows`);
      return rows;
    }
  }
};
const total = async (path) => (await snipe('GET', `${path}&limit=1`)).total;
async function reported() {
  const listed = await all('/hardware');
  const archived = await all('/hardware?status=Archived');
  return {
    listed, assets: [...listed, ...archived],
    overdue: await all('/hardware/audits/overdue'),
    licences: await all('/licenses'),
    activity: (await all('/reports/activity?action_type=checkout')).filter((r) => r.item?.type === 'asset'),
    currencies: new Map((await all('/locations')).map((l) => [l.id, l.currency])),
  };
}
async function theirs(own, data, values) {
  const id = values.company === undefined ? undefined : Number(data.companies.get(values.company)[0]);
  const mine = (row) => id === undefined || row.company?.id === id;
  const q = id === undefined ? '' : `&company_id=${id}`;
  const assets = own.assets.filter(mine);
  const money = new Map();
  const kept = own.listed.filter(mine);
  for (const a of kept.filter((x) => x.purchase_cost)) {
    const c = own.currencies.get(a.location?.id) || 'EUR';
    const [n, cents] = money.get(c) ?? [0, 0];
    money.set(c, [n + 1, cents + Math.round(Number(String(a.purchase_cost).replaceAll(',', '')) * 100)]);
  }
  const companyOf = new Map(own.assets.map((a) => [a.id, a.company?.id]));
  return {
    total: kept.length,
    out: await total(`/hardware?status=Deployed${q}`),
    ready: await total(`/hardware?status=RTD${q}`),
    held: (await total(`/hardware?status=Pending${q}`)) + (await total(`/hardware?status=Undeployable${q}`)),
    warranty: own.listed.filter(mine).filter((a) => a.warranty_expires?.date >= TODAY && a.warranty_expires.date <= plus(TODAY, 90))
      .map((a) => `${a.asset_tag} ${a.warranty_expires.date}`).sort(),
    audits: own.overdue.filter(mine).map((a) => a.asset_tag).sort(),
    status: top(count(assets, (a) => a.status_label?.name ?? 'No status')),
    category: folded(top(count(kept, (a) => a.category?.name ?? 'No category'))),
    value: [...money].sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0])).map(([c, [n, cents]]) => [c, n, cents / 100]),
    checkouts: monthly(own.activity.filter((r) => id === undefined || companyOf.get(r.item.id) === id).map((r) => r.action_date.datetime.slice(0, 10)), values),
    licences: own.licences.filter(mine).filter((l) => (!l.expiration_date || l.expiration_date.date > TODAY) && l.free_seats_count <= l.seats * 0.1)
      .map((l) => [l.name, l.seats, l.free_seats_count]).sort((a, b) => a[2] - b[2] || a[0].localeCompare(b[0])),
  };
}

const SCENARIOS = {
  'no filters': {},
  'company Harbor Dental': { company: 'Harbor Dental' },
  'company Pine Logistics': { company: 'Pine Logistics' },
  'company Maple School': { company: 'Maple School' },
  'unknown company': { company: 'Nobody' },
  'last 90 days': { start: '@day:89', end: '@day:0' },
  'start and end': { start: day(200), end: day(60) },
  'start only': { start: day(100) },
  'end only': { end: day(120) },
  'all three': { start: day(300), end: day(20), company: 'Harbor Dental' },
};
const data = read();
const own = await reported();
for (const [name, values] of Object.entries(SCENARIOS)) {
  say(`\n== ${name} ${JSON.stringify(values)}`);
  const results = await run(values);
  const want = expected(data, values);
  for (const [ref, wanted] of Object.entries(want)) compare(`${name}: ${ref} equals the separate query`, results[ref].error ?? cells(results[ref].rows), wanted);
  if (values.company === 'Nobody') continue;
  const seen = await theirs(own, data, values);
  const got = (ref) => cells(results[ref].rows);
  for (const ref of ['total', 'out', 'ready', 'held']) compare(`${name}: ${ref} equals Snipe-IT`, got(ref)[0]?.[0], seen[ref]);
  compare(`${name}: warranty rows equal Snipe-IT`, got('warranty').map((r) => `${r[0]} ${r[3]}`).sort(), seen.warranty.slice(0, 100));
  compare(`${name}: audits overdue equal Snipe-IT`, got('audits').map((r) => r[0]).sort(), seen.audits.slice(0, 100));
  for (const ref of ['status', 'category', 'value', 'checkouts', 'licences']) compare(`${name}: ${ref} equals Snipe-IT`, got(ref), seen[ref]);
}
const base = await run({});
say(`\nfigures with no filters: ${JSON.stringify(Object.fromEntries(Object.entries(base).map(([ref, r]) => [ref, r.rows?.length > 12 ? `${r.rows.length} rows, first ${JSON.stringify(r.rows[0])}` : r.rows])))}`);
for (const name of ['company Harbor Dental', 'last 90 days']) {
  const results = await run(SCENARIOS[name]);
  say(`figures, ${name}: ${JSON.stringify(Object.fromEntries(['total', 'out', 'ready', 'held', 'value', 'checkouts'].map((ref) => [ref, results[ref].rows])))}`);
}

// ---- the account cannot read what the cards do not use ----
for (const query of ['SELECT password FROM users LIMIT 1', 'SELECT email, username FROM users LIMIT 1', 'SELECT * FROM users LIMIT 1',
  'SELECT * FROM oauth_access_tokens LIMIT 1', 'SELECT serial FROM licenses LIMIT 1', 'SELECT license_email FROM licenses LIMIT 1',
  'SELECT serial FROM assets LIMIT 1', 'SELECT * FROM settings LIMIT 1', 'SELECT ldap_pword FROM settings LIMIT 1', 'SELECT note FROM action_logs LIMIT 1',
  'UPDATE assets SET name = NULL']) {
  let refused = '';
  try { sql(query, 'mijascope', READER); } catch (error) { refused = String(error.stderr).trim().split('\n').at(-1); }
  check(`refused: ${query}`, /denied/.test(refused), refused);
}

// ---- Snipe-IT's own dashboard, for the record ----
await page.goto(`${SNIPE}/`, { waitUntil: 'networkidle' });
await sleep(2000);
await shot('snipe-dashboard', true);
const front = (await page.innerText('body')).replace(/\s+/g, ' ');
say(`Snipe-IT's own front page reads: ${front.slice(0, 500)}`);
const headline = front.match(/(\d+) Assets view all/)?.[1];
const ours = (await run({})).total.rows?.[0]?.[0];
check("Assets equals the number on Snipe-IT's front page", Number(headline) === Number(ours), `${ours} against ${headline}`);

// ---- the screens a person uses, and the public link ----
const titles = new Map(widgets.map((w) => [w.id, w.title]));
const refOf = new Map(draft.questions.map((q) => [q.title, q.ref]));
async function visit(url) {
  const other = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: 'en-US' });
  const tab = await other.newPage();
  const ran = {};
  tab.on('response', async (r) => {
    const found = r.url().match(/\/public\/[0-9a-f]+\/widgets\/(\d+)\/run/);
    if (found) ran[refOf.get(titles.get(Number(found[1])))] = r.ok() ? (await r.json().catch(() => ({}))).rows : { error: r.status() };
  });
  await tab.goto(url, { waitUntil: 'networkidle' });
  await sleep(2500);
  await tab.setViewportSize({ width: 1600, height: 1700 });
  await sleep(2500);
  return { other, tab, ran };
}
async function publicLink(name, values, picture) {
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByText('I understand that anyone with the link will see this data').waitFor();
  await page.getByLabel('I understand that anyone with the link will see this data').check();
  await page.getByRole('button', { name: 'Create public link' }).click();
  await page.getByText('The public link is ready').waitFor();
  const url = await page.evaluate(() => [...document.querySelectorAll('input, textarea')].map((e) => e.value).concat(document.body.innerText.split(/\s+/)).find((v) => /\/p\/[0-9a-f]{64}/.test(v)));
  const secret = url.match(/\/p\/([0-9a-f]{64})/)[1];
  const { other, tab, ran } = await visit(url);
  await tab.screenshot({ path: `out/${picture}.png` });
  const text = (await tab.innerText('body')).replace(/\s+/g, ' ');
  check(`${name} link: opens with no cookie and no sign-in`, text.includes('Public, read-only view') && (await other.cookies()).length === 0);
  const signed = await run(values);
  const wrong = draft.questions.map((q) => q.ref).filter((ref) => !Array.isArray(ran[ref]) || !same(cells(ran[ref]), cells(signed[ref].rows)));
  check(`${name} link: the visitor gets the same figures in all ${draft.questions.length} cards`, wrong.length === 0, wrong.map((ref) => `${ref} ${short(ran[ref])}`).join(' ; '));
  const first = cards.get('total');
  const forced = await other.request.post(`${ORIGIN}/api/v1/public/${secret}/widgets/${first}/run`, { data: { filters: { company: ['Maple School'] } }, headers: { origin: ORIGIN } });
  const answer = forced.ok() ? Number((await forced.json()).rows[0][0]) : forced.status();
  check(`${name} link: a company sent by hand changes nothing`, answer === Number(signed.total.rows[0][0]), `${forced.status()}, ${answer} against ${signed.total.rows[0][0]}`);
  const private_ = await other.request.get(`${ORIGIN}/api/v1/dashboards/${dashboardId}`);
  const card = await other.request.post(`${ORIGIN}/api/v1/widgets/${first}/run`, { data: { filters: {} }, headers: { origin: ORIGIN } });
  check(`${name} link: the dashboard itself and its cards still need a sign-in`, private_.status() === 401 && card.status() === 401, `${private_.status()} ${card.status()}`);
  const definition = await (await other.request.get(`${ORIGIN}/api/v1/public/${secret}`)).text();
  check(`${name} link: the public definition carries no SQL`, !/SELECT |FROM assets/.test(definition), definition.slice(0, 120));
  const list = await api('GET', '/admin/public-links');
  const links = Array.isArray(list) ? list : Object.values(list).find(Array.isArray);
  const newest = links.map((l) => l.id).sort((a, b) => b - a)[0];
  await api('DELETE', `/admin/public-links/${newest}`);
  const dead = await other.request.get(`${ORIGIN}/api/v1/public/${secret}`);
  check(`${name} link: once revoked it answers 404`, dead.status() === 404, `${dead.status()}`);
  await other.close();
}
try {
  await page.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
  await sleep(2000);
  await publicLink('whole', {}, 'public-link');
  await page.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
  await page.getByLabel('Company', { exact: true }).fill('Harbor Dental');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForLoadState('networkidle');
  await sleep(2500);
  await shot('filtered', true);
  say(`address with a company typed: ${page.url().replace(ORIGIN, '')}`);
  await publicLink('company', { company: 'Harbor Dental' }, 'public-link-company');
} catch (error) { await fail(error); }

// ---- pictures ----
for (const theme of ['light', 'dark']) {
  for (const [kind, options] of [['', { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 }],
    ['phone-', { viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }]]) {
    const view = await browser.newContext({ ...options, locale: 'en-US', colorScheme: theme, storageState: await context.storageState() });
    const tab = await view.newPage();
    await tab.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
    await sleep(3500);
    await tab.screenshot({ path: `out/snipeit-${kind}${theme}.png` });
    const alerts = await tab.locator('section[data-card] [role=alert]').count();
    check(`${kind || 'desktop '}${theme}: no card shows an error`, alerts === 0, alerts);
    await tab.setViewportSize({ width: options.viewport.width, height: kind ? 3800 : 1700 });
    await sleep(2500);
    await tab.screenshot({ path: `out/full-${kind}${theme}.png`, scale: 'css' });
    await view.close();
  }
}

// ---- a large installation: half a million assets ----
const columns = sql("SELECT GROUP_CONCAT(CONCAT('`', column_name, '`') ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'snipeit' AND table_name = 'assets' AND column_name NOT IN ('id', 'asset_tag') AND extra NOT LIKE '%GENERATED%'");
sql(`INSERT INTO assets (id, asset_tag, ${columns}) SELECT a.id + s.seq * 1000, CONCAT(a.asset_tag, '-', s.seq), ${columns.split(',').map((c) => `a.${c}`).join(',')}
  FROM assets AS a JOIN seq_1_to_780 AS s WHERE a.id < 1000;
CREATE TABLE copied AS SELECT * FROM action_logs WHERE item_type LIKE 'App_Models_Asset' AND item_id < 1000;
INSERT INTO action_logs (action_type, item_type, item_id, action_date, created_at, updated_at)
  SELECT x.action_type, x.item_type, x.item_id + s.seq * 1000, x.action_date - INTERVAL (s.seq * 37 % 1000) DAY, x.created_at, x.updated_at FROM copied AS x JOIN seq_1_to_780 AS s;
DROP TABLE copied;
ANALYZE TABLE assets, action_logs;`);
say(`\nlarge: ${table("SELECT (SELECT COUNT(*) FROM assets), (SELECT COUNT(*) FROM action_logs), (SELECT COUNT(*) FROM action_logs WHERE action_type = 'checkout')")[0].join(' ')} (assets, log rows, check-outs)`);
docker(['restart', 'mijascope']);
await healthy();
for (const [name, values] of [['no filters', {}], ['company', SCENARIOS['company Harbor Dental']], ['last 90 days', SCENARIOS['last 90 days']], ['all three', SCENARIOS['all three']]]) {
  const results = await run(values);
  say(`large, ${name}: ${Object.entries(results).map(([ref, r]) => `${ref} ${r.error ? `ERROR ${r.error}` : `${r.ms} ms`}`).join(', ')}`);
  const slow = Object.entries(results).filter(([, r]) => r.error || r.ms > 2000);
  check(`large, ${name}: every card answers under 2 seconds`, slow.length === 0, slow.map(([ref, r]) => `${ref} ${r.error ?? `${r.ms} ms`}`).join(', '));
}
await page.goto(`${ORIGIN}/dashboards/${dashboardId}`, { waitUntil: 'networkidle' });
await sleep(4000);
await shot('large', true);
say(docker(['stats', '--no-stream', '--format', 'MijaScope memory {{.MemUsage}}', 'mijascope']));
await browser.close();
say(failed ? `${failed} checks failed` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
