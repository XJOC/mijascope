// Does in a real browser what a new user does (admin, database, draft import),
// then checks every card against a separate calculation and LiteLLM's own API.
//   node dash.mjs full | empty
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { argv, env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { FILTERS, expected, load, same } from './expected.mjs';
import { STACK, check, compose, day, finish, psql, rows, say, today } from './lib.mjs';

const MODE = argv[2] ?? 'full';
// A release from before LiteLLM recorded response times.
const OLDER = MODE === 'older';
const SLOW = 'Slowest models: average seconds per successful request';
const NEWEST = 'Newest keys';
// The query for people who use another tool: run by the read-only account.
const PLAIN = { asked: readFileSync('plain.sql', 'utf8'), fixed: readFileSync('plain-fixed.sql', 'utf8') };
const readerSql = sql => compose(['exec', '-T', '-e', `PGPASSWORD=${env.MIJASCOPE_DB_PASSWORD}`, 'db', 'psql', '-h', '127.0.0.1', '-U', 'mijascope_reader', '-d', 'litellm', '-qAtX', '-v', 'ON_ERROR_STOP=1', '-F', '|'], sql).trim();
const ORIGIN = 'http://127.0.0.1:8080';
const ADMIN = { email: 'admin@example.com', name: 'Test Admin', password: env.ADMIN_PASSWORD };
const draft = JSON.parse(readFileSync('litellm.json', 'utf8'));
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
// One sign-in to the Admin UI, through the address its login form posts to.
async function signIn() {
  const answer = await fetch('http://127.0.0.1:4000/login', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: 'admin', password: env.LITELLM_MASTER_KEY }) });
  const made = rows('SELECT key_alias, max_budget, created_at, expires FROM "LiteLLM_VerificationToken" WHERE team_id = \'litellm-dashboard\' AND expires <= created_at + INTERVAL \'25 hours\' AND max_budget <= 1');
  check('a real Admin UI sign-in made a short-lived key', answer.status < 400 && made.length >= 1, `${answer.status} ${JSON.stringify(made)}`);
}
await signIn();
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
say('setup screen:', await words(page.locator('body')));
await page.getByRole('button', { name: 'Create admin account' }).click();
await page.getByRole('link', { name: 'Add database' }).first().click();
await page.getByLabel('Name', { exact: true }).fill('LiteLLM');
await page.getByLabel('Database type').selectOption({ label: 'PostgreSQL' });
await page.getByLabel('Environment variable name for the connection URL').fill('LITELLM_DB_URL');
await page.getByLabel('Schema name').fill('public');
await shot('1-database');
await page.getByRole('button', { name: 'Add database' }).click();
await page.getByText('Database added, and the connection works.').waitFor();
check('the database was added with the reader account and the connection works', true);
const source = (await (await context.request.get(`${ORIGIN}/api/v1/admin/projects`)).json())[0].id;
for (const q of draft.questions) {
  for (const values of [{}, Object.fromEntries(q.filters.map(f => [f.name, [f.kind === 'date' ? today : 'Search']]))]) {
    const answer = await context.request.post(`${ORIGIN}/api/v1/projects/${source}/preview-sql`, { data: { sql: q.sql_query, filters: q.filters, values }, headers: { origin: ORIGIN } });
    const said = answer.ok() ? '' : `${answer.status()} ${(await answer.text()).slice(0, 300)}`;
    if (OLDER && q.title === SLOW) check(`query of "${q.title}" fails on the older release, ${JSON.stringify(values)}`, !answer.ok(), said);
    else if (!answer.ok()) check(`query of "${q.title}" runs with ${JSON.stringify(values)}`, false, said);
  }
}
page.on('response', async r => { if (r.url().includes('/drafts/') && r.status() >= 400) say('draft refused:', r.status(), await r.text()); });
await page.goto(`${ORIGIN}/`);
await page.getByRole('button', { name: 'New', exact: true }).click();
await page.getByRole('menuitem', { name: 'Import a dashboard draft' }).click();
const dialog = page.getByRole('dialog').last();
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', { name: 'Open JSON file' }).click()]);
await chooser.setFiles('litellm.json');
await dialog.getByLabel('Folder').selectOption({ index: 1 });
await dialog.getByLabel('Database', { exact: true }).selectOption({ index: 1 });
say('import screen:', await words(dialog));
say('folder offered:', await dialog.getByLabel('Folder').locator('option:checked').innerText());
await shot('2-import');
await dialog.getByRole('button', { name: 'Preview draft' }).click();
await page.getByRole('button', { name: 'Approve and save' }).waitFor();
const summaries = page.getByRole('dialog').last().locator('details > summary');
check('the review lists every question', await summaries.count() === titles.length, `${await summaries.count()}`);
for (let i = 0; i < titles.length; i += 1) await summaries.nth(i).click();
await shot('3-review');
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
const view = (await api('GET', `/dashboards/${board}`)).body;
const widgets = view.widgets;
say('widgets:', widgets.map(w => `${w.id}:${w.title}`).join(' ; '));
const titleOf = new Map(widgets.map(w => [w.id, w.title]));
const sentFilters = (title, filters) => Object.fromEntries(draft.questions.find(q => q.title === title).filters.map(f => [f.name, filters[f.name] ?? []]));
async function cards(filters) {
  const got = {};
  for (const w of widgets) {
    const answer = await api('POST', `/widgets/${w.id}/run`, { filters: sentFilters(w.title, filters) });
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
    const checked = titles.filter(t => !(OLDER && t === SLOW));
    const wrong = checked.filter(t => !Array.isArray(got[t]) || !same(got[t], want[t]));
    check(`${stage}: ${checked.length} cards equal the separate calculation, filter ${name}`, wrong.length === 0,
      wrong.map(t => `${t}: got ${JSON.stringify(got[t]).slice(0, 700)} want ${JSON.stringify(want[t]).slice(0, 700)}`).join(' ;; '));
  }
  writeFileSync(`out/cards-${stage}.json`, JSON.stringify(all, null, 1));
  say(`\n== ${stage}: figures with the filters empty ==`);
  for (const t of titles) say(`${t}: ${JSON.stringify(all.empty[t]).slice(0, 600)}`);
  say(`== ${stage}: team Search ==`);
  for (const t of titles) say(`${t}: ${JSON.stringify(all['team Search'][t]).slice(0, 400)}`);
  return all;
}

async function screen(theme, device, path, name, url = `${ORIGIN}/dashboards/${board}`) {
  const c = await browser.newContext({ ...device, locale: 'en-US', colorScheme: theme });
  await c.addCookies(await context.cookies());
  const p = await c.newPage();
  const problems = [];
  p.on('pageerror', e => problems.push(e.message));
  p.on('response', r => { if (r.url().includes('/api/') && r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  await p.goto(url, { waitUntil: 'networkidle' });
  await sleep(3000);
  await p.screenshot({ path: `${path}/${name}.png` });
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`${name}: drawn without a failed request and without sideways scrolling`, problems.length === 0 && wide <= 0, `${problems.join(' ')} ${wide}`);
  const text = await words(p.locator('body'));
  await c.close();
  return text;
}
const desktop = { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 };
const phone = { viewport: { width: 390, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

if (MODE === 'empty') {
  say('rows in the daily table of a fresh installation:', psql('SELECT count(*) FROM "LiteLLM_DailyUserSpend";'));
  const all = await compare('empty-install');
  check('empty installation: no card returns an error', Object.values(all).every(got => titles.every(t => Array.isArray(got[t]))));
  say('screen:', await screen('light', desktop, 'out', 'empty-install'));
  await screen('light', { viewport: { width: 1440, height: 1900 } }, 'out', 'empty-install-tall');
  await browser.close();
  finish();
} else if (OLDER) {
  await older();
} else {
  await full();
}

// What an owner of an older release gets: ten cards, and one that cannot answer.
async function older() {
  const seed = JSON.parse(readFileSync('out/seed.json', 'utf8'));
  const sql = readFileSync('out/reader-sql.log', 'utf8');
  say('\n== reader.sql on the older release ==\n' + sql);
  check('reader.sql stops at the first of its last two lines', /column "total_response_time_ms" of relation "LiteLLM_DailyUserSpend" does not exist/.test(sql) && sql.match(/^GRANT$/gm).length === 9, `${sql.match(/^GRANT$/gm)?.length} GRANT statements ran`);
  const grants = [...readFileSync('reader.sql', 'utf8').split('-- LiteLLM v1.104')[0].matchAll(/GRANT SELECT \(([^)]+)\)\s+ON "(\w+)"/g)];
  const missing = grants.flatMap(([, columns, table]) => columns.split(',').map(c => c.trim())
    .filter(c => psql(`SELECT has_column_privilege('mijascope_reader', '"${table}"', '${c}', 'SELECT');`) !== 't').map(c => `${table}.${c}`));
  check('every column granted before the last two lines is readable', grants.length === 7 && missing.length === 0, `${grants.length} tables; missing: ${missing.join(' ') || 'none'}`);
  const real = await compare('older-v1.92.0');
  againstLiteLLM(seed, real);
  againstSpendLogs(real);
  readerLimits();
  newestKeys(seed, real);
  plain(seed);
  say('\nthe slowest-models card answers:', JSON.stringify(real.empty[SLOW]));
  const c = await browser.newContext({ viewport: { width: 1600, height: 2000 }, locale: 'en-US' });
  await c.addCookies(await context.cookies());
  const p = await c.newPage();
  await p.goto(`${ORIGIN}/dashboards/${board}`, { waitUntil: 'networkidle' });
  await sleep(3000);
  await p.screenshot({ path: 'out/older-tall.png', fullPage: true });
  const text = await words(p.locator('body'));
  say('on screen, around the slowest-models card:', text.slice(text.indexOf(SLOW)));
  await c.close();
  await templateStops();
  await browser.close();
  finish();
}

// ---- LiteLLM's own numbers, today's real traffic only ----
function againstLiteLLM(seed, got) {
  const { own } = seed;
  const kpi = t => Number(got.empty[t][0][0]);
  say('\n== LiteLLM API (today) vs MijaScope (filters empty) ==');
  const pairs = [['spend', own.user.meta.total_spend, kpi('Spend (USD)')], ['requests', own.user.meta.total_api_requests, kpi('Requests')],
    ['failed %', Math.round(1000 * own.user.meta.total_failed_requests / own.user.meta.total_api_requests) / 10, kpi('Failed requests (%)')],
    ['tokens', own.user.meta.total_tokens, kpi('Tokens')]];
  for (const [what, theirs, ours] of pairs) check(`/user/daily/activity ${what}`, Math.abs(theirs - ours) < 0.0101, `LiteLLM ${theirs}, MijaScope ${ours}`);
  const add = (map, k, v) => map.set(k, (map.get(k) ?? 0) + v);
  const perTeam = new Map(), perModel = new Map();
  for (const d of own.team.results) for (const [id, e] of Object.entries(d.breakdown.entities ?? {})) add(perTeam, Object.entries(seed.teams).find(([, v]) => v === id)?.[0] ?? id, e.metrics.spend);
  for (const d of own.user.results) for (const [name, m] of Object.entries(d.breakdown.model_groups ?? {})) add(perModel, name, m.metrics.spend);
  say('/team/daily/activity total_spend:', own.team.meta.total_spend, '| per team:', JSON.stringify([...perTeam]));
  say('/user/daily/activity per model group:', JSON.stringify([...perModel]));
  say('/global/spend (SpendLogs view):', JSON.stringify(own.globalSpend), '| /global/spend/teams:', JSON.stringify(own.globalTeams).slice(0, 700));
  say('/team/info:', JSON.stringify(own.teamInfo));
  for (const [name, spend] of got.empty['Top 10 teams by spend (USD)'].filter(([n]) => n !== 'No team')) {
    const theirs = perTeam.get(name.replace(' (deleted)', ''));
    check(`/team/daily/activity spend of ${name}`, theirs !== undefined && Math.abs(theirs - spend) < 0.0101, `LiteLLM ${theirs}, MijaScope ${spend}`);
  }
  for (const [name, spend] of got.empty['Top 10 models by spend (USD)']) check(`/user/daily/activity spend of model ${name}`, Math.abs((perModel.get(name) ?? -1) - spend) < 0.0101, `LiteLLM ${perModel.get(name)}, MijaScope ${spend}`);
  for (const [name, used, spend, budget] of got.empty['Team budgets and current spend (USD)']) {
    const t = own.teamInfo[name];
    const theirs = t.max_budget === null ? ['No budget', 'No budget'] : [`${(100 * t.spend / t.max_budget).toFixed(1)}%`, t.max_budget.toFixed(2)];
    check(`/team/info of ${name}: spend, budget, share used`, Math.abs(t.spend - spend) < 0.0101 && used === theirs[0] && budget === theirs[1], `LiteLLM ${t.spend} ${theirs.join(' ')}, MijaScope ${spend} ${used} ${budget}`);
  }
  for (const [date, spend] of got.empty['Spend per day (USD)']) {
    const theirs = own.user.results.filter(d => d.date === date).reduce((sum, d) => sum + d.metrics.spend, 0);
    check(`/user/daily/activity spend on ${date}`, Math.abs(theirs - spend) < 0.0101, `LiteLLM ${theirs}, MijaScope ${spend}`);
  }
  const perKey = new Map(), failed = new Map();
  for (const d of own.user.results) {
    for (const [hash, k] of Object.entries(d.breakdown.api_keys ?? {})) {
      const at = perKey.get(hash) ?? [0, 0, 0];
      perKey.set(hash, [at[0] + k.metrics.spend, at[1] + k.metrics.api_requests, at[2] + k.metrics.failed_requests]);
    }
    for (const [name, m] of Object.entries(d.breakdown.model_groups ?? {})) add(failed, name, m.metrics.failed_requests);
    // A model LiteLLM does not know has no model group, only a name without a provider.
    for (const [name, m] of Object.entries(d.breakdown.models ?? {})) if (!name.includes('/') && !(name in (d.breakdown.model_groups ?? {}))) add(failed, name || 'Unknown model', m.metrics.failed_requests);
  }
  for (const [name, spend, , requests, errors] of got.empty['Top 10 keys by spend (USD)']) {
    const alias = name.replace(' (deleted)', '');
    const key = seed.keys.find(k => (alias.startsWith('sk-') ? k.alias === null : k.alias === alias));
    const theirs = perKey.get(key?.hash) ?? [NaN, NaN, NaN];
    check(`/user/daily/activity key ${name}: spend, requests, failed`, Math.abs(theirs[0] - spend) < 0.0101 && theirs[1] === Number(requests) && theirs[2] === Number(errors), `LiteLLM ${theirs.join(' ')}, MijaScope ${spend} ${requests} ${errors}`);
  }
  // LiteLLM's per-model breakdown has no entry for a request without a model name.
  const unnamed = own.user.meta.total_failed_requests - [...failed.values()].reduce((a, b) => a + b, 0);
  if (!failed.has('Unknown model') && unnamed) failed.set('Unknown model', unnamed);
  for (const [name, count] of got.empty['Failed requests by model, top 10']) check(`/user/daily/activity failed requests of ${name}`, failed.get(name) === Number(count), `LiteLLM ${failed.get(name)}, MijaScope ${count}`);
}

// The request log is a third, independent source while nothing has been copied.
function againstSpendLogs(got) {
  const logs = what => rows(`SELECT ${what}`);
  const total = logs(`round(sum(spend)::numeric, 4) AS spend, count(*) AS requests, count(*) FILTER (WHERE status = 'failure') AS failed, sum(prompt_tokens + completion_tokens) AS tokens FROM "LiteLLM_SpendLogs"`)[0];
  say('\n== LiteLLM_SpendLogs ==', JSON.stringify(total));
  check('request log: spend', Math.abs(total.spend - got.empty['Spend (USD)'][0][0]) < 0.0101, `${total.spend} vs ${got.empty['Spend (USD)'][0][0]}`);
  check('request log: requests', total.requests === Number(got.empty.Requests[0][0]), `${total.requests} vs ${got.empty.Requests[0][0]}`);
  check('request log: tokens', total.tokens === Number(got.empty['Tokens'][0][0]), `${total.tokens} vs ${got.empty['Tokens'][0][0]}`);
  const perModel = logs(`COALESCE(NULLIF(model_group, ''), NULLIF(model, ''), 'Unknown model') AS model, count(*) FILTER (WHERE status = 'failure') AS failed, round((avg(request_duration_ms) FILTER (WHERE status = 'success'))::numeric / 1000, 2) AS seconds FROM "LiteLLM_SpendLogs" GROUP BY 1 ORDER BY 1`);
  say('request log per model:', JSON.stringify(perModel));
  for (const [name, failed] of got.empty['Failed requests by model, top 10']) check(`request log: failures of ${name}`, perModel.find(m => m.model === name)?.failed === Number(failed), `${perModel.find(m => m.model === name)?.failed} vs ${failed}`);
  for (const [name, seconds] of OLDER ? [] : got.empty[SLOW]) check(`request log: average seconds of ${name}`, Math.abs((perModel.find(m => m.model === name)?.seconds ?? -1) - seconds) < 0.0101, `${perModel.find(m => m.model === name)?.seconds} vs ${seconds}`);
}

// Today's rows copied to the 59 days before, weekdays higher, slow growth, one
// jump 18 days ago. This is generated history: LiteLLM did not serve it.
function copyHistory() {
  const factor = `(CASE WHEN extract(isodow FROM current_date - n) IN (6, 7) THEN 0.3 ELSE 1.0 END) * (1 - 0.35 * n / 59.0) * (CASE WHEN n < 18 THEN 1.0 ELSE 0.66 END) * (0.86 + (abs(hashtext('day' || n)) % 29) / 100.0)`;
  for (const [table, who] of [['LiteLLM_DailyUserSpend', 'user_id'], ['LiteLLM_DailyTeamSpend', 'team_id']]) {
    psql(`INSERT INTO "${table}" (id, ${who}, date, api_key, model, model_group, custom_llm_provider, mcp_namespaced_tool_name, endpoint,
        prompt_tokens, completion_tokens, spend, api_requests, successful_requests, failed_requests, total_response_time_ms, timed_requests, updated_at)
      SELECT gen_random_uuid()::text, ${who}, to_char(current_date - n, 'YYYY-MM-DD'), api_key, model, model_group, custom_llm_provider, mcp_namespaced_tool_name, endpoint,
        round(prompt_tokens * f), round(completion_tokens * f), spend * f, round(api_requests * f), round(api_requests * f) - round(failed_requests * f), round(failed_requests * f),
        COALESCE(round(total_response_time_ms * least(round(timed_requests * f), round(api_requests * f) - round(failed_requests * f)) / NULLIF(timed_requests, 0)), 0),
        least(round(timed_requests * f), round(api_requests * f) - round(failed_requests * f)), now()
      FROM "${table}" CROSS JOIN LATERAL (SELECT n, ${factor} AS f FROM generate_series(1, 59) AS n) AS earlier
      WHERE date = '${today}' AND round(api_requests * f) >= 1;`);
  }
  // LiteLLM's budget counter would have grown with that history.
  psql(`UPDATE "LiteLLM_TeamTable" t SET spend = (SELECT COALESCE(sum(spend), 0) FROM "LiteLLM_DailyTeamSpend" d WHERE d.team_id = t.team_id AND (t.budget_duration IS NULL OR d.date >= '${day(29)}'));
    UPDATE "LiteLLM_TeamTable" SET max_budget = round((spend / CASE team_alias WHEN 'Support' THEN 0.92 WHEN 'Search' THEN 1.08 ELSE 0.35 END)::numeric) WHERE max_budget IS NOT NULL;`);
  say('after the copy:', psql('SELECT count(*), min(date), max(date), round(sum(spend)::numeric, 2) FROM "LiteLLM_DailyUserSpend";'));
}

// ---- the public link ----
async function visit(url, extra = {}) {
  const c = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: 'en-US', colorScheme: 'light', ...extra });
  const p = await c.newPage();
  const ran = {};
  p.on('response', async r => {
    const found = r.url().match(/\/public\/[0-9a-f]+\/widgets\/(\d+)\/run/);
    if (found) ran[titleOf.get(Number(found[1]))] = r.ok() ? (await r.json().catch(() => ({}))).rows : { error: r.status() };
  });
  await p.goto(url, { waitUntil: 'networkidle' });
  await sleep(3000);
  return { c, p, ran };
}
// The cards under the fold load when they come into view.
async function seeAll(p) {
  for (let i = 0; i < 8; i += 1) { await p.mouse.wheel(0, 600); await sleep(500); }
  await sleep(2000);
}

async function publicLink(want) {
  say('\n== public link ==');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${ORIGIN}/dashboards/${board}`, { waitUntil: 'networkidle' });
  // The link keeps the filters the dashboard shows when it is made.
  await page.getByRole('button', { name: /^Period/ }).click();
  await page.getByRole('radio', { name: /^Last 30 days/ }).click();
  await page.waitForLoadState('networkidle');
  await sleep(1500);
  say('period chip:', (await page.getByRole('button', { name: /^Period/ }).innerText()).replace(/\n/g, ' '), '| address:', page.url().replace(ORIGIN, ''));
  await shot('4-period');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByText('I understand that anyone with the link will see this data').waitFor();
  say('share panel:', await words(page.getByRole('dialog').last()));
  await page.getByLabel('I understand that anyone with the link will see this data').check();
  await shot('5-share');
  await page.getByRole('button', { name: 'Create public link' }).click();
  await page.getByText('The public link is ready').waitFor();
  const panel = page.getByRole('dialog').last();
  say('after creating:', (await words(panel)).replace(/[0-9a-f]{64}/g, '<token>'));
  const url = await page.evaluate(() => [...document.querySelectorAll('input, textarea')].map(e => e.value).concat(document.body.innerText.split(/\s+/)).find(v => /\/p\/[0-9a-f]{64}/.test(v)));
  const token = url.match(/\/p\/([0-9a-f]{64})/)[1];
  check('the panel shows the link, built from the address in the browser', url.startsWith(`${ORIGIN}/p/`), url.replace(token, '<token>'));

  const saved = JSON.stringify((await api('GET', '/admin/public-links')).body);
  check('the link stores a moving period, not two fixed dates', saved.includes('@day:29') && saved.includes('@day:0'), saved.replace(/[0-9a-f]{64}/g, '<token>').slice(0, 300));
  const { c, p, ran } = await visit(url);
  await p.screenshot({ path: 'out/public-link.png' });
  await seeAll(p);
  const text = await words(p.locator('body'));
  say('visitor sees:', text.slice(0, 1500));
  say('visitor buttons:', JSON.stringify(await p.getByRole('button').allInnerTexts()), '| inputs:', await p.locator('input, select').count());
  check('a browser with no cookie opens the link without signing in', text.includes('Public, read-only view') && (await c.cookies()).length === 0);
  const wrong = titles.filter(t => !Array.isArray(ran[t]) || !same(ran[t], want[t]));
  check('the visitor gets the same figures as the signed-in dashboard (every card)', wrong.length === 0, wrong.map(t => `${t}: ${JSON.stringify(ran[t])?.slice(0, 200)}`).join(' ; '));
  await p.setViewportSize({ width: 390, height: 760 });
  await sleep(1500);
  await p.mouse.wheel(0, -20000);
  await sleep(800);
  await p.screenshot({ path: 'out/public-link-phone.png' });

  const first = widgets.find(w => w.title === 'Requests');
  const forced = await c.request.post(`${ORIGIN}/api/v1/public/${token}/widgets/${first.id}/run`, { data: { filters: { team: ['Support'] } }, headers: { origin: ORIGIN } });
  check('a visitor cannot change the filters: a filter sent by hand is ignored', forced.ok() && Number((await forced.json()).rows[0][0]) === Number(want.Requests[0][0]), `${forced.status()}`);
  const private_ = await c.request.get(`${ORIGIN}/api/v1/dashboards/${board}`);
  const signedRun = await c.request.post(`${ORIGIN}/api/v1/widgets/${first.id}/run`, { data: { filters: {} }, headers: { origin: ORIGIN } });
  const list = await c.request.get(`${ORIGIN}/api/v1/admin/projects`);
  check('the link opens nothing else: dashboard, card run and database list need a sign-in', private_.status() === 401 && signedRun.status() === 401 && list.status() === 401, `${private_.status()} ${signedRun.status()} ${list.status()}`);
  const definition = await (await c.request.get(`${ORIGIN}/api/v1/public/${token}`)).text();
  check('the public definition carries no SQL', !definition.includes('LiteLLM_Daily'), definition.slice(0, 200));
  await c.close();

  // A second link, made with a team chosen, keeps that team.
  const second = await api('POST', `/admin/dashboards/${board}/public-links`, { filters: { start: ['@day:6'], end: ['@day:0'], team: ['Search'] } });
  const token2 = JSON.stringify(second.body).match(/[0-9a-f]{64}/)?.[0];
  check('a link with a team and a moving period can be made', !!token2, `${second.status}`);
  const two = await visit(`${ORIGIN}/p/${token2}`);
  await seeAll(two.p);
  const narrowed = expected(load(), { start: [day(6)], end: [today], team: ['Search'] });
  check('that link shows only the Search team, for the last 7 days', titles.every(t => Array.isArray(two.ran[t]) && same(two.ran[t], narrowed[t])), JSON.stringify(two.ran.Requests));
  say('second link header:', (await words(two.p.locator('body'))).slice(0, 400));
  await two.p.screenshot({ path: 'out/public-link-team.png' });
  const links = (await api('GET', '/admin/public-links')).body;
  const newest = Math.max(...links.map(l => l.id));
  await api('DELETE', `/admin/public-links/${newest}`);
  const dead = await two.c.request.get(`${ORIGIN}/api/v1/public/${token2}`);
  check('a revoked link stops at once', dead.status() === 404, `${dead.status()}`);
  await two.c.close();
  say('lock notice on the shared dashboard:', (await words((await (async () => { await page.goto(`${ORIGIN}/dashboards/${board}`, { waitUntil: 'networkidle' }); return page.locator('body'); })()))).slice(0, 500));

  // Without PUBLIC_URL only local and private addresses may run cards.
  const asHost = host => new Promise((done, failed) => {
    const req = httpRequest({ host: '127.0.0.1', port: 8080, method: 'POST', path: `/api/v1/public/${token}/widgets/${first.id}/run`, headers: { host, origin: `http://${host}`, 'content-type': 'application/json', 'content-length': 2 } },
      res => { let text = ''; res.on('data', d => { text += d; }); res.on('end', () => done(`${res.statusCode} ${text.slice(0, 80)}`)); });
    req.on('error', failed);
    req.end('{}');
  });
  const named = await asHost('bi.example.test');
  const lan = await asHost('192.168.1.20:8080');
  const nas = await asHost('nas.local:8080');
  check('without PUBLIC_URL: a public name is refused', named.startsWith('403') || named.startsWith('4'), named);
  check('without PUBLIC_URL: a private network address and a .local name work', lan.startsWith('200') && nas.startsWith('200'), `${lan.slice(0, 3)} ${nas.slice(0, 3)}`);

  // Behind HTTPS with PUBLIC_URL, the way to share it with others.
  compose(['up', '-d', 'mijascope', 'caddy'], undefined, ['-f', `${STACK}/public.yml`]);
  await sleep(4000);
  await up();
  const tls = await visit(`https://mijascope.test/p/${token}`, { ignoreHTTPSErrors: true });
  await seeAll(tls.p);
  check('with PUBLIC_URL and HTTPS the same link opens on that address', titles.every(t => Array.isArray(tls.ran[t]) && same(tls.ran[t], want[t])), JSON.stringify(tls.ran.Requests));
  await tls.p.screenshot({ path: 'out/public-link-https.png' });
  await tls.c.close();
  const old = await fetch(`${ORIGIN}/api/v1/public/${token}/widgets/${first.id}/run`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: '{}' });
  say('after PUBLIC_URL is set, a card run through http://127.0.0.1:8080 answers', old.status);
  compose(['up', '-d', 'mijascope']);
  compose(['rm', '-sf', 'caddy'], undefined, ['-f', `${STACK}/public.yml`]);
  await sleep(3000);
  await up();
}


function plain(seed) {
  say('\n== the plain query, run as mijascope_reader, real traffic ==');
  const names = Object.fromEntries(Object.entries(seed.teams).map(([name, id]) => [id, name]));
  const theirs = new Map();
  for (const d of seed.own.team.results) for (const [id, e] of Object.entries(d.breakdown.entities ?? {})) {
    const name = ['Support', 'Search', 'Marketing', 'Research'].includes(names[id]) ? names[id] : 'No team, or deleted';
    theirs.set(name, (theirs.get(name) ?? 0) + e.metrics.spend);
  }
  for (const [which, sql] of Object.entries(PLAIN)) {
    const lines = readerSql(sql);
    say(`${which}:\n${lines}`);
    const found = lines.split('\n').map(l => l.split('|'));
    const ok = found.length === theirs.size && found.every(r => Math.abs(theirs.get(r.at(-2)) - Number(r.at(-1))) <= 0.0051);
    check(`${which}: each team's spend equals /team/daily/activity`, ok, JSON.stringify([...theirs]));
    const rounded = found.reduce((sum, r) => sum + Number(r.at(-1)), 0);
    const exact = readerSql(sql.replace('round(sum(d.spend)::numeric, 2)', 'sum(d.spend)')).split('\n').reduce((sum, l) => sum + Number(l.split('|').at(-1)), 0);
    check(`${which}: the unrounded rows add up to the total spend`, Math.abs(exact - seed.own.user.meta.total_spend) < 1e-6, `rows ${exact}, LiteLLM ${seed.own.user.meta.total_spend}, rounded rows add up to ${rounded.toFixed(2)}`);
  }
  // Two teams with one name, and a team without a name. Undone by the rollback.
  for (const [which, sql] of Object.entries(PLAIN)) say(`${which}, with two teams named Twin and one without a name (1 USD each):\n` + psql(`BEGIN;
    INSERT INTO "LiteLLM_TeamTable" (team_id, team_alias) VALUES ('edge-a', 'Twin'), ('edge-b', 'Twin'), ('edge-c', NULL);
    INSERT INTO "LiteLLM_DailyTeamSpend" (id, team_id, date, api_key, model, model_group, custom_llm_provider, mcp_namespaced_tool_name, endpoint, spend, updated_at)
      SELECT 'edge-row-' || x, x, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 'edge', 'm', 'm', 'p', '', '/x', 1, now() FROM unnest(ARRAY['edge-a', 'edge-b', 'edge-c']) AS x;
    SET LOCAL ROLE mijascope_reader;
    ${sql}
    ROLLBACK;`));
}

function plainLarge() {
  say('\n== the plain query on the large installation ==');
  say(psql(`SELECT 'rows: ' || count(*) || ', in the last 30 days: ' || count(*) FILTER (WHERE date >= to_char((now() AT TIME ZONE 'UTC') - interval '29 days', 'YYYY-MM-DD')) FROM "LiteLLM_DailyTeamSpend";`));
  for (const [which, sql] of Object.entries(PLAIN)) {
    readerSql(sql);
    const plan = readerSql(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`);
    say(`${which}:\n${plan}`);
    check(`${which}: reads through the index on date`, /Index (Only )?Scan (using|on) "?LiteLLM_DailyTeamSpend_date_idx/.test(plan), plan.match(/Execution Time: [\d.]+ ms/)?.[0]);
  }
}

// The card against what LiteLLM's own key API says.
function newestKeys(seed, got) {
  say('\n== Newest keys against /key/list and /key/info ==');
  const list = got.empty[NEWEST];
  say(list.map(r => r.join(' | ')).join('\n'));
  say('/key/list:', seed.own.keyList.map(k => `${k.key_alias ?? k.key_name} ${k.team_id ?? '-'} ${k.max_budget}`).join(' ; '));
  const budget = k => k.max_budget ?? (k.budget_id === seed.own.templateBudget.budget_id ? seed.own.templateBudget.max_budget : null);
  const same = (row, k) => row[0] === k.created_at.slice(0, 16).replace('T', ' ')
    && row[3] === (budget(k) === null ? 'No budget' : budget(k).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
    && Math.abs(row[4] - k.spend) < 0.0101;
  say('template key in /key/info: max_budget', seed.own.templateInfo.max_budget, '| budget table:', JSON.stringify(seed.own.templateInfo.litellm_budget_table ?? null).slice(0, 200), '| /budget/info max_budget:', seed.own.templateBudget.max_budget);
  const live = list.filter(r => !r[1].endsWith(' (deleted)') && r[2] !== 'Admin UI');
  const listed = seed.own.keyList;
  const wrong = listed.filter(k => !live.some(r => r[1] === (k.key_alias || k.key_name) && same(r, k)));
  check('every key in /key/list is in the card with the same created time, budget and spend', wrong.length === 0 && live.length === listed.length, `${listed.length} listed, ${live.length} in the card; wrong: ${wrong.map(k => `${k.key_alias} ${k.max_budget} ${k.created_at} ${k.spend}`).join(' ; ')}`);
  for (const [name, k] of Object.entries(seed.own.hiddenInfo)) {
    const row = list.find(r => r[1] === k.key_name && r[2] === 'Admin UI');
    check(`the card shows the key filed under the Admin UI team (${name}), which /key/list leaves out`, !!row && !listed.some(x => x.key_name === k.key_name), `${row?.join(' | ')} | /key/info budget ${k.max_budget}, expires ${k.expires}`);
  }
  const deleted = list.find(r => r[1] === 'old-summarizer (deleted)');
  check('the deleted key shows with what /key/info said before it was deleted', !!deleted && deleted[0] === seed.own.goneInfo.created_at.slice(0, 16).replace('T', ' ') && Math.abs(deleted[4] - seed.own.goneInfo.spend) < 0.0101, `${deleted?.join(' | ')} | /key/info ${seed.own.goneInfo.created_at} spend ${seed.own.goneInfo.spend}`);
  check('the Admin UI sign-in key is not in the card', !list.some(r => r[2] === 'Admin UI' && r[3] !== 'No budget' && Number(r[3].replaceAll(',', '')) <= 1 && !Object.values(seed.own.hiddenInfo).some(k => k.key_name === r[1])), '');
}

// Does a budget that comes from a template really stop a key? Run last: it
// adds two requests to the figures.
async function templateStops() {
  say('\n== is a template budget enforced? ==');
  const api = async (path, body, key = env.LITELLM_MASTER_KEY) => {
    const answer = await fetch(`http://127.0.0.1:4000${path}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: answer.status, json: await answer.json().catch(() => ({})) };
  };
  const template = await api('/budget/new', { max_budget: 0.0000001 });
  const key = await api('/key/generate', { key_alias: 'tiny-template', budget_id: template.json.budget_id });
  const ask = () => api('/v1/chat/completions', { model: 'gpt-4o', messages: [{ role: 'user', content: 'Generated test request.' }] }, key.json.key);
  const first = await ask();
  await sleep(20000);
  const second = await ask();
  const refused = second.status >= 400 && /budget/i.test(JSON.stringify(second.json));
  say('first request:', first.status, '| second:', second.status, JSON.stringify(second.json).slice(0, 250), '| enforced:', refused);
}

function readerLimits() {
  say('\n== the reader account ==');
  const asReader = sql => {
    try {
      return `allowed: ${compose(['exec', '-T', '-e', `PGPASSWORD=${env.MIJASCOPE_DB_PASSWORD}`, 'db', 'psql', '-h', '127.0.0.1', '-U', 'mijascope_reader', '-d', 'litellm', '-qAtX', '-v', 'ON_ERROR_STOP=1'], sql).trim().slice(0, 60)}`;
    } catch (error) { return String(error.stderr).trim().split('\n')[0]; }
  };
  for (const sql of ['SELECT messages FROM "LiteLLM_SpendLogs" LIMIT 1', 'SELECT response FROM "LiteLLM_SpendLogs" LIMIT 1', 'SELECT requester_ip_address FROM "LiteLLM_SpendLogs" LIMIT 1',
    'SELECT * FROM "LiteLLM_VerificationToken" LIMIT 1', 'SELECT metadata FROM "LiteLLM_VerificationToken" LIMIT 1', 'SELECT user_email FROM "LiteLLM_UserTable" LIMIT 1',
    'SELECT members_with_roles FROM "LiteLLM_TeamTable" LIMIT 1', 'SELECT * FROM "LiteLLM_ProxyModelTable" LIMIT 1', 'SELECT * FROM "LiteLLM_CredentialsTable" LIMIT 1',
    'SET default_transaction_read_only = off; UPDATE "LiteLLM_TeamTable" SET spend = 0']) {
    const answer = asReader(sql);
    check(`refused: ${sql}`, /permission denied/.test(answer), answer);
  }
}

async function large() {
  say('\n== 500,000 rows in each daily table ==');
  psql(`INSERT INTO "LiteLLM_TeamTable" (team_id, team_alias) SELECT 'load-team-' || g, 'Load team ' || g FROM generate_series(0, 39) g;
    INSERT INTO "LiteLLM_VerificationToken" (token, key_alias, team_id) SELECT 'load-key-' || g, 'load key ' || g, 'load-team-' || (g % 40) FROM generate_series(0, 1369) g;`);
  for (const [table, who, value] of [['LiteLLM_DailyUserSpend', 'user_id', `'load-user-' || (i % 200)`], ['LiteLLM_DailyTeamSpend', 'team_id', `'load-team-' || ((i / 365) % 40)`]]) {
    psql(`INSERT INTO "${table}" (id, ${who}, date, api_key, model, model_group, custom_llm_provider, mcp_namespaced_tool_name, endpoint, spend, prompt_tokens, completion_tokens, api_requests, successful_requests, failed_requests, total_response_time_ms, timed_requests, updated_at)
      SELECT '${who}-load-' || i, ${value}, to_char(current_date - (i % 365), 'YYYY-MM-DD'), 'load-key-' || (i / 365), 'gpt-4o', 'load-model-' || (i % 7), 'openai', '', '/chat/completions', 0.01, 100, 50, 10, 9, 1, 5000, 9, now() FROM generate_series(0, 499999) i;
      ANALYZE "${table}";`);
  }
  say('rows:', psql('SELECT (SELECT count(*) FROM "LiteLLM_DailyUserSpend"), (SELECT count(*) FROM "LiteLLM_DailyTeamSpend");'));
  const project = (await api('GET', '/admin/projects')).body[0].id;
  let worst = 0;
  say('card | all time | last 30 days | one team, all time | one team, last 30 days (seconds)');
  for (const q of draft.questions) {
    const took = [];
    for (const filters of [{}, { start: [day(29)], end: [today] }, { team: ['Load team 1'] }, { team: ['Load team 1'], start: [day(29)], end: [today] }]) {
      const values = Object.fromEntries(q.filters.filter(f => filters[f.name]).map(f => [f.name, filters[f.name]]));
      const began = performance.now();
      const answer = await api('POST', `/projects/${project}/preview-sql`, { sql: q.sql_query, filters: q.filters, values });
      const seconds = (performance.now() - began) / 1000;
      worst = Math.max(worst, seconds);
      took.push(answer.status === 200 ? seconds.toFixed(2) : `ERROR ${answer.status} ${JSON.stringify(answer.body)}`);
    }
    say(`${q.title} | ${took.join(' | ')}`);
  }
  check('every card answers within 2 seconds on the large installation', worst < 2, `worst ${worst.toFixed(2)} s`);
}

async function full() {
  const seed = JSON.parse(readFileSync('out/seed.json', 'utf8'));
  const real = await compare('today-real');
  againstLiteLLM(seed, real);
  againstSpendLogs(real);
  readerLimits();
  const refused = await api('POST', `/projects/${(await api('GET', '/admin/projects')).body[0].id}/preview-sql`, { sql: 'SELECT messages FROM "LiteLLM_SpendLogs" LIMIT 1', filters: [], values: {} });
  check('MijaScope itself cannot read messages with this account', refused.status >= 400, `${refused.status} ${JSON.stringify(refused.body)}`);
  plain(seed);
  newestKeys(seed, real);

  copyHistory();
  compose(['restart', 'mijascope']);
  await up();
  await compare('with-history');

  for (const theme of ['light', 'dark']) {
    say(`screen ${theme}:`, (await screen(theme, desktop, 'out', `litellm-${theme}`)).slice(0, 900));
    await screen(theme, phone, 'out', `litellm-phone-${theme}`);
  }
  await screen('light', { viewport: { width: 1600, height: 2000 } }, 'out', 'review-desktop-tall');
  await screen('light', { viewport: { width: 390, height: 4200 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, 'out', 'review-phone-tall');
  await screen('light', { viewport: { width: 1600, height: 3000 } }, 'out', 'review-desktop-all');
  await screen('light', { viewport: { width: 390, height: 6200 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, 'out', 'review-phone-all');
  await screen('light', { viewport: { width: 1600, height: 900 } }, 'out', 'review-team-filter', `${ORIGIN}/dashboards/${board}?team=Search`);

  await publicLink(expected(load(), { start: [day(29)], end: [today] }));
  await large();
  plainLarge();
  await templateStops();
  await browser.close();
  finish();
}
