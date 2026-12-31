// Does in a real browser what a new user does (admin, database, draft import),
// then checks every card against a separate calculation, against Dify's own
// statistics API and against what the model server served.
//   node dash.mjs full | empty
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { argv, env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { FILTERS, expected, load, same } from './expected.mjs';
import { check, compose, day, finish, psql, say, today } from './lib.mjs';

const MODE = argv[2] ?? 'full';
const ORIGIN = 'http://127.0.0.1:8080';
const ADMIN = { email: 'admin@example.com', name: 'Test Admin', password: env.ADMIN_PASSWORD };
const draft = JSON.parse(readFileSync('dify.json', 'utf8'));
const titles = draft.questions.map(q => q.title);
mkdirSync('out', { recursive: true });

async function up() {
  for (let i = 0; i < 300; i += 1) {
    if ((await fetch(`${ORIGIN}/api/v1/health`).catch(() => null))?.ok) return;
    await sleep(200);
  }
  throw new Error(compose(['logs', 'mijascope']));
}
await up();
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const shot = name => page.screenshot({ path: `out/step-${name}.png` });
const words = async where => (await where.innerText()).replace(/\n+/g, ' | ');

// ---- the stranger's steps, by the words on the screen ----
await page.goto(`${ORIGIN}/`);
await page.locator('input[name=name]').fill(ADMIN.name);
await page.locator('input[name=email]').fill(ADMIN.email);
await page.locator('input[name=password]').fill(ADMIN.password);
await page.getByRole('button', { name: 'Create admin account' }).click();
await page.getByRole('link', { name: 'Add database' }).first().click();
await page.getByLabel('Name', { exact: true }).fill('Dify');
await page.getByLabel('Database type').selectOption({ label: 'PostgreSQL' });
await page.getByLabel('Environment variable name for the connection URL').fill('DIFY_DB_URL');
await page.getByLabel('Schema name').fill('public');
await shot('1-database');
await page.getByRole('button', { name: 'Add database' }).click();
await page.getByText('Database added, and the connection works.').waitFor();
check('the database was added with the reader account and the connection works', true);
const source = (await (await context.request.get(`${ORIGIN}/api/v1/admin/projects`)).json())[0].id;
for (const q of draft.questions) {
  for (const values of [{}, Object.fromEntries(q.filters.map(f => [f.name, [f.kind === 'date' ? today : 'Support triage']]))]) {
    const answer = await context.request.post(`${ORIGIN}/api/v1/projects/${source}/preview-sql`, { data: { sql: q.sql_query, filters: q.filters, values }, headers: { origin: ORIGIN } });
    if (!answer.ok()) check(`query of "${q.title}" runs with ${JSON.stringify(values)}`, false, `${answer.status()} ${(await answer.text()).slice(0, 300)}`);
  }
}
page.on('response', async r => { if (r.url().includes('/drafts/') && r.status() >= 400) say('draft refused:', r.status(), await r.text()); });
await page.goto(`${ORIGIN}/`);
await page.getByRole('button', { name: 'New', exact: true }).click();
await page.getByRole('menuitem', { name: 'Import a dashboard draft' }).click();
const dialog = page.getByRole('dialog').last();
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', { name: 'Open JSON file' }).click()]);
await chooser.setFiles('dify.json');
await dialog.getByLabel('Folder').selectOption({ index: 1 });
await dialog.getByLabel('Database', { exact: true }).selectOption({ index: 1 });
await shot('2-import');
await dialog.getByRole('button', { name: 'Preview draft' }).click();
await page.getByRole('button', { name: 'Approve and save' }).waitFor();
const summaries = page.getByRole('dialog').last().locator('details > summary');
check('the review lists every question', await summaries.count() === titles.length, `${await summaries.count()}`);
for (let i = 0; i < titles.length; i += 1) await summaries.nth(i).click();
await page.getByRole('button', { name: 'Approve and save' }).click();
await page.waitForURL(/\/dashboards\/\d+/);
const board = Number(page.url().match(/dashboards\/(\d+)/)[1]);
check('the draft was imported through the interface', board > 0, `dashboard ${board}`);

// ---- cards through MijaScope's own API ----
const api = async (method, path, data) => {
  const answer = await context.request.fetch(`${ORIGIN}/api/v1${path}`, { method, data, headers: { origin: ORIGIN } });
  const text = await answer.text();
  return { status: answer.status(), body: text ? JSON.parse(text) : null };
};
const widgets = (await api('GET', `/dashboards/${board}`)).body.widgets;
async function cards(filters) {
  const got = {};
  for (const w of widgets) {
    const sent = Object.fromEntries(draft.questions.find(q => q.title === w.title).filters.map(f => [f.name, filters[f.name] ?? []]));
    const answer = await api('POST', `/widgets/${w.id}/run`, { filters: sent });
    got[w.title] = answer.status === 200 ? answer.body.rows : { error: `${answer.status} ${JSON.stringify(answer.body)}` };
  }
  return got;
}

async function compare(stage) {
  const raw = load();
  const all = {};
  for (const [name, filters] of FILTERS) {
    const got = await cards(filters);
    const want = expected(raw, filters);
    all[name] = got;
    const wrong = titles.filter(t => !Array.isArray(got[t]) || !same(got[t], want[t]));
    check(`${stage}: ${titles.length} cards equal the separate calculation, filter ${name}`, wrong.length === 0,
      wrong.map(t => `${t}: got ${JSON.stringify(got[t]).slice(0, 900)} want ${JSON.stringify(want[t]).slice(0, 900)}`).join(' ;; '));
  }
  writeFileSync(`out/cards-${stage}.json`, JSON.stringify(all, null, 1));
  say(`\n== ${stage}: figures with the filters empty ==`);
  for (const t of titles) say(`${t}: ${JSON.stringify(all.empty[t]).slice(0, 1100)}`);
  return all;
}

async function screen(theme, device, name) {
  const c = await browser.newContext({ ...device, locale: 'en-US', colorScheme: theme });
  await c.addCookies(await context.cookies());
  const p = await c.newPage();
  const problems = [];
  p.on('pageerror', e => problems.push(e.message));
  p.on('response', r => { if (r.url().includes('/api/') && r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  await p.goto(`${ORIGIN}/dashboards/${board}`, { waitUntil: 'networkidle' });
  await sleep(3000);
  await p.screenshot({ path: `out/${name}.png` });
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`${name}: drawn without a failed request and without sideways scrolling`, problems.length === 0 && wide <= 0, `${problems.join(' ')} ${wide}`);
  await c.close();
}
const desktop = { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 };
const phone = { viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const tallDesktop = { viewport: { width: 1600, height: 2600 } };
const tallPhone = { viewport: { width: 390, height: 5600 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

// ---- the public link ----
async function publicLink() {
  say('\n== public link ==');
  await page.goto(`${ORIGIN}/dashboards/${board}`, { waitUntil: 'networkidle' });
  // The link keeps the filters the dashboard shows when it is made.
  await page.getByRole('button', { name: /^Period/ }).click();
  await page.getByRole('radio', { name: /^Last 30 days/ }).click();
  await page.waitForLoadState('networkidle');
  await sleep(1500);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByText('I understand that anyone with the link will see this data').waitFor();
  await page.getByLabel('I understand that anyone with the link will see this data').check();
  await page.getByRole('button', { name: 'Create public link' }).click();
  await page.getByText('The public link is ready').waitFor();
  const url = await page.evaluate(() => [...document.querySelectorAll('input, textarea')].map(e => e.value).concat(document.body.innerText.split(/\s+/)).find(v => /\/p\/[0-9a-f]{64}/.test(v)));
  const token = url.match(/\/p\/([0-9a-f]{64})/)[1];
  const saved = JSON.stringify((await api('GET', '/admin/public-links')).body);
  check('public link: it stores a moving period, not two fixed dates', saved.includes('@day:29') && saved.includes('@day:0'));

  const visitor = await browser.newContext({ viewport: { width: 1600, height: 2600 }, locale: 'en-US' });
  const p = await visitor.newPage();
  const ran = {};
  p.on('response', async r => {
    const found = r.url().match(/\/public\/[0-9a-f]+\/widgets\/(\d+)\/run/);
    if (found) ran[widgets.find(w => w.id === Number(found[1])).title] = r.ok() ? (await r.json()).rows : { error: r.status() };
  });
  await p.goto(url, { waitUntil: 'networkidle' });
  await sleep(4000);
  for (let i = 0; i < 6; i += 1) { await p.mouse.wheel(0, 900); await sleep(500); }
  await sleep(2000);
  await p.screenshot({ path: 'out/public-link.png', fullPage: true });
  const seen = await words(p.locator('body'));
  check('public link: a browser with no cookie opens it without signing in', seen.includes('Public, read-only view') && (await visitor.cookies()).length === 0);
  const want = expected(load(), { start: [day(29)], end: [today] });
  const wrong = titles.filter(t => !Array.isArray(ran[t]) || !same(ran[t], want[t]));
  check('public link: the visitor gets the last 30 days on every card', wrong.length === 0, wrong.map(t => `${t}: ${JSON.stringify(ran[t])?.slice(0, 200)}`).join(' ; '));
  say('public link: the visitor reads these names:', JSON.stringify([...new Set([...(ran['Cost by app'] ?? []).map(r => r[0]), ...(ran['Retried and failed steps'] ?? []).map(r => r[0]), ...(ran['Cost by model'] ?? []).map(r => r[0])])]));
  const runs = widgets.find(w => w.title === 'Runs');
  const forced = await visitor.request.post(`${ORIGIN}/api/v1/public/${token}/widgets/${runs.id}/run`, { data: { filters: { app: ['Support triage'] } }, headers: { origin: ORIGIN } });
  check('public link: a filter sent by hand is ignored', forced.ok() && Number((await forced.json()).rows[0][0]) === want.Runs[0][0], `${forced.status()}`);
  const closed = [await visitor.request.get(`${ORIGIN}/api/v1/dashboards/${board}`), await visitor.request.get(`${ORIGIN}/api/v1/admin/projects`),
    await visitor.request.post(`${ORIGIN}/api/v1/widgets/${runs.id}/run`, { data: { filters: {} }, headers: { origin: ORIGIN } })].map(r => r.status());
  check('public link: it opens nothing else without a sign-in', closed.every(s => s === 401), closed.join(' '));
  const definition = await (await visitor.request.get(`${ORIGIN}/api/v1/public/${token}`)).text();
  check('public link: the page definition carries no SQL', !definition.includes('workflow_node_executions'));
  await visitor.close();
}

// ---- Dify's own statistics, today's real traffic only ----
function againstDify(seed) {
  const raw = load();
  say('\n== Dify\'s own statistics against MijaScope\'s rows ==');
  for (const [name, own] of Object.entries(seed.own)) {
    const id = seed.apps[name];
    const total = (answer, field) => (answer?.data ?? []).reduce((sum, d) => sum + Number(d[field] ?? 0), 0);
    const ours = expected(raw, { app: [name] });
    if (own.costs) {
      const real = raw.messages.filter(m => m.app_id === id && m.invoke_from !== 'debugger');
      say(`${name}: Dify statistics tokens ${total(own.costs, 'token_count')}, price ${total(own.costs, 'total_price')} ${[...new Set((own.costs.data ?? []).map(d => d.currency))].join(',')} | messages: currency ${[...new Set(real.map(m => m.currency))].join(',')} | MijaScope: cost ${ours['Model cost'][0][0]}, tokens ${ours.Tokens[0][0]}, runs ${ours.Runs[0][0]}`);
    } else {
      const tests = raw.runs.filter(r => r.app_id === id && r.triggered_from === 'debugging');
      const testSteps = raw.steps.filter(s => s.app_id === id && (s.workflow_run_id === null || tests.some(r => r.id === s.workflow_run_id)));
      const testTokens = testSteps.reduce((sum, s) => sum + Number(JSON.parse(s.execution_metadata || '{}').total_tokens ?? 0), 0);
      const runs = total(own.runs, 'runs');
      const tokens = total(own.tokens, 'token_count');
      check(`${name}: runs, Dify's statistics and MijaScope without test runs`, runs === ours.Runs[0][0] - tests.length, `Dify ${runs}, MijaScope ${ours.Runs[0][0]} of which ${tests.length} test runs`);
      say(`${name}: tokens, Dify statistics ${tokens} | MijaScope ${ours.Tokens[0][0]} of which ${testTokens} from test runs | cost ${ours['Model cost'][0][0]} (Dify shows none for workflow apps)`);
    }
  }
}

// What a provider would bill against what Dify wrote down, model by model.
function againstProvider(got) {
  const ledger = JSON.parse(readFileSync('out/ledger.json', 'utf8'));
  say('\n== served by the model server against Dify\'s records (all time, today) ==');
  const billed = new Map();
  for (const c of ledger.filter(c => c.status === 200)) {
    const at = billed.get(c.model) ?? [0, 0];
    billed.set(c.model, [at[0] + 1, at[1] + c.prompt_tokens + c.completion_tokens]);
  }
  const recorded = new Map();
  for (const [model, , , calls, tokens] of got.empty['Cost by model']) recorded.set(model.split('/').pop(), [Number(calls), Number(tokens)]);
  for (const [model, [calls, tokens]] of billed) {
    const [c, t] = recorded.get(model) ?? [0, 0];
    say(`${model}: served ${calls} calls, ${tokens} tokens | Dify recorded ${c} calls, ${t} tokens | not recorded ${calls - c} calls, ${tokens - t} tokens`);
  }
  // The stand-in also answers Dify's request for a conversation title, with the
  // default model. Dify keeps no row for it, so the gap is one call per new conversation.
  const titles = (billed.get('gpt-4o-mini')?.[0] ?? 0) - (recorded.get('gpt-4o-mini')?.[0] ?? 0);
  const conversations = Number(psql('SELECT count(*) FROM conversations;'));
  check('calls Dify recorded nowhere equal the new conversations (one title call each)', titles === conversations, `${titles} unrecorded calls, ${conversations} conversations`);
  say('failed calls the model server saw:', ledger.filter(c => c.status !== 200).map(c => `${c.status}`).join(' '));
}

function readerLimits() {
  say('\n== the reader account ==');
  const asReader = sql => {
    try {
      return `allowed: ${compose(['exec', '-T', '-e', `PGPASSWORD=${env.MIJASCOPE_DB_PASSWORD}`, 'db_postgres', 'psql', '-h', '127.0.0.1', '-U', 'mijascope_reader', '-d', 'dify', '-qAtX', '-v', 'ON_ERROR_STOP=1'], sql).trim().slice(0, 80)}`;
    } catch (error) { return String(error.stderr).trim().split('\n')[0]; }
  };
  for (const sql of ['SELECT inputs FROM workflow_runs LIMIT 1', 'SELECT outputs FROM workflow_runs LIMIT 1', 'SELECT graph FROM workflow_runs LIMIT 1', 'SELECT error FROM workflow_runs LIMIT 1',
    'SELECT process_data FROM workflow_node_executions LIMIT 1', 'SELECT inputs FROM workflow_node_executions LIMIT 1', 'SELECT outputs FROM workflow_node_executions LIMIT 1',
    'SELECT query FROM messages LIMIT 1', 'SELECT answer FROM messages LIMIT 1', 'SELECT message FROM messages LIMIT 1', 'SELECT from_end_user_id FROM messages LIMIT 1',
    'SELECT name FROM conversations LIMIT 1', 'SELECT email FROM accounts LIMIT 1', 'SELECT * FROM provider_credentials LIMIT 1', 'SELECT * FROM provider_model_credentials LIMIT 1', 'SELECT * FROM api_tokens LIMIT 1',
    'SET default_transaction_read_only = off; UPDATE apps SET name = name']) {
    const answer = asReader(sql);
    check(`refused: ${sql}`, /permission denied/.test(answer), answer);
  }
  say('the function returns:', asReader(`SELECT DISTINCT mijascope_step_model(id) FROM workflow_node_executions WHERE node_type = 'llm'`).replace(/\n/g, ' ; '));
  const shape = asReader("SELECT pg_get_function_result('mijascope_step_retries()'::regprocedure)");
  check('the retry function gives four columns and no text of a try', shape.startsWith('allowed: TABLE(app_id uuid, title text, created_at timestamp without time zone, ret'), shape);
  say('the retry function returns (steps retried, tries):', asReader('SELECT count(*), sum(retries) FROM mijascope_step_retries()'));
}

// Today's rows copied to the 59 days before: fewer at weekends, slow growth,
// one jump 18 days ago. Generated history: Dify did not run it.
function copyHistory() {
  const keep = key => `abs(hashtext(${key}::text || '-' || n)) % 100 < 100 * (CASE WHEN extract(isodow FROM current_date - n) IN (6, 7) THEN 0.3 ELSE 0.85 END) * (1 - 0.35 * n / 59.0) * (CASE WHEN n < 18 THEN 1.0 ELSE 0.6 END)`;
  const moved = 'CASE WHEN t.workflow_run_id IS NOT NULL THEN CAST(md5(t.workflow_run_id::text || n) AS uuid) END';
  const fresh = `'id', CAST(md5(t.id::text || n) AS uuid), 'created_at', t.created_at - n * INTERVAL '1 day'`;
  // Each copied run is scaled by its own factor, so the copies are not ten equal
  // runs on ten days. All rows of one run share the factor.
  const factor = key => `(0.35 + (abs(hashtext(${key}::text || '#' || n)) % 1000) / 700.0)`;
  const scaled = (column, key) => `'${column}', round((t.${column} * ${factor(key)})::numeric, 7)`;
  const counted = (column, key) => `'${column}', round(t.${column} * ${factor(key)})::bigint`;
  const run = 'COALESCE(t.workflow_run_id, t.id)';
  const step = `'execution_metadata', CASE WHEN t.execution_metadata LIKE '%"total_price"%' THEN
    (t.execution_metadata::jsonb || jsonb_build_object(
      'total_price', round((t.execution_metadata::jsonb ->> 'total_price')::numeric * ${factor(run)}, 7)::text,
      'total_tokens', round((t.execution_metadata::jsonb ->> 'total_tokens')::numeric * ${factor(run)})))::text
    ELSE t.execution_metadata END`;
  const copy = (table, key, extra) => psql(`INSERT INTO ${table} SELECT (jsonb_populate_record(t, jsonb_build_object(${fresh}${extra}))).*
    FROM ${table} t CROSS JOIN generate_series(1, 59) AS n WHERE t.created_at >= '${today}' AND ${keep(key)};`);
  copy('workflow_runs', 't.id', `, ${counted('total_tokens', 't.id')}, ${scaled('elapsed_time', 't.id')}`);
  copy('workflow_node_executions', 'COALESCE(t.workflow_run_id, t.id)', `, 'workflow_run_id', ${moved}, ${step}`);
  copy('messages', 'COALESCE(t.workflow_run_id, t.id)', `, 'workflow_run_id', ${moved}, ${scaled('total_price', run)},
    ${counted('message_tokens', run)}, ${counted('answer_tokens', run)}, ${scaled('provider_response_latency', run)}`);
  say('after the copy:', psql(`SELECT (SELECT count(*) FROM workflow_runs), (SELECT count(*) FROM workflow_node_executions), (SELECT count(*) FROM messages), (SELECT min(created_at) FROM workflow_runs);`));
}

async function large() {
  say('\n== about 500,000 step rows ==');
  const have = Number(psql('SELECT count(*) FROM workflow_node_executions;'));
  const times = Math.ceil(500000 / have);
  const moved = 'CASE WHEN t.workflow_run_id IS NOT NULL THEN CAST(md5(t.workflow_run_id::text || \'x\' || g) AS uuid) END';
  const fresh = `'created_at', t.created_at - (g % 300) * INTERVAL '1 day'`;
  for (const [table, id, extra] of [['workflow_runs', `CAST(md5(t.id::text || 'x' || g) AS uuid)`, ''], ['workflow_node_executions', 'gen_random_uuid()', `, 'workflow_run_id', ${moved}`], ['messages', 'gen_random_uuid()', `, 'workflow_run_id', ${moved}`]]) {
    psql(`INSERT INTO ${table} SELECT (jsonb_populate_record(t, jsonb_build_object('id', ${id}, ${fresh}${extra}))).* FROM ${table} t CROSS JOIN generate_series(1, ${times}) AS g;
      ANALYZE ${table};`);
  }
  say('rows: runs, steps, messages:', psql('SELECT (SELECT count(*) FROM workflow_runs), (SELECT count(*) FROM workflow_node_executions), (SELECT count(*) FROM messages);'));
  const project = (await api('GET', '/admin/projects')).body[0].id;
  let worst = 0;
  say('card | all time | last 30 days | one app, all time | one app, last 30 days (seconds)');
  for (const q of draft.questions) {
    const took = [];
    for (const filters of [{}, { start: [day(29)], end: [today] }, { app: ['Support triage'] }, { app: ['Support triage'], start: [day(29)], end: [today] }]) {
      const values = Object.fromEntries(q.filters.filter(f => filters[f.name]).map(f => [f.name, filters[f.name]]));
      const began = performance.now();
      const answer = await api('POST', `/projects/${project}/preview-sql`, { sql: q.sql_query, filters: q.filters, values });
      const seconds = (performance.now() - began) / 1000;
      worst = Math.max(worst, seconds);
      took.push(answer.status === 200 ? seconds.toFixed(2) : `ERROR ${answer.status} ${JSON.stringify(answer.body)}`);
    }
    say(`${q.title} | ${took.join(' | ')}`);
  }
  say(`slowest card on the large installation: ${worst.toFixed(2)} s`);
  say('average length of process_data on model steps here:', psql("SELECT round(avg(length(process_data))) FROM workflow_node_executions WHERE node_type = 'llm';"));
  for (const [what, sql] of [['retry function, one call', 'SELECT count(*), sum(retries) FROM mijascope_step_retries()'],
    ['model function, 100 calls', "SELECT count(mijascope_step_model(id)) FROM (SELECT id FROM workflow_node_executions WHERE node_type = 'llm' LIMIT 100) AS s"]]) {
    const took = [];
    for (let i = 0; i < 3; i += 1) {
      const began = performance.now();
      const answer = await api('POST', `/projects/${project}/preview-sql`, { sql: `${sql} /* ${i} */`, filters: [], values: {} });
      took.push(answer.status === 200 ? ((performance.now() - began) / 1000).toFixed(2) : `ERROR ${answer.status}`);
    }
    say(`${what}: ${took.join(' | ')} seconds`);
  }
}

if (MODE === 'empty') {
  say('rows on a fresh installation:', psql('SELECT (SELECT count(*) FROM workflow_runs), (SELECT count(*) FROM messages);'));
  const all = await compare('empty-install');
  check('empty installation: no card returns an error', Object.values(all).every(got => titles.every(t => Array.isArray(got[t]))));
  await screen('light', desktop, 'empty-install');
} else {
  const seed = JSON.parse(readFileSync('out/seed.json', 'utf8'));
  const real = await compare('today-real');
  againstDify(seed);
  againstProvider(real);
  readerLimits();
  const refused = await api('POST', `/projects/${source}/preview-sql`, { sql: 'SELECT inputs FROM workflow_runs LIMIT 1', filters: [], values: {} });
  check('MijaScope itself cannot read inputs with this account', refused.status >= 400, `${refused.status} ${JSON.stringify(refused.body)}`);
  copyHistory();
  compose(['restart', 'mijascope']);
  await up();
  await compare('with-history');
  for (const theme of ['light', 'dark']) {
    await screen(theme, desktop, `dify-${theme}`);
    await screen(theme, phone, `dify-phone-${theme}`);
  }
  await screen('light', tallDesktop, 'review-desktop-tall');
  await screen('light', tallPhone, 'review-phone-tall');
  await publicLink();
  await large();
}
await browser.close();
finish();
