// What the upgrade from the published server changes for a role that "browses" a
// PostgreSQL or SQLite database, and what is left after a way back.
//
//   node qa/roles.mjs <published binary> <new binary>
//
// Everything is generated: one shop on PostgreSQL, SQLite and MySQL, an admin,
// a person who builds in a folder, and one who only views it. Both have the
// middle level on every database.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { argv, env as around, exit } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const [published, fresh] = argv.slice(2).map(path => resolve(path));
const data = resolve('upgrade');
mkdirSync(data, { recursive: true });
const PORT = 8090;
const origin = `http://127.0.0.1:${PORT}`;
const settings = { ...around, DATABASE_PATH: join(data, 'mijhar.db'), BIND_ADDR: `127.0.0.1:${PORT}`, PUBLIC_URL: origin };
let failed = 0;
const say = (ok, text) => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok   ' : 'WRONG'} ${text}`);
};

async function serve(binary) {
  const log = openSync(join(data, 'server.log'), 'a');
  const child = spawn(binary, [], { cwd: data, env: settings, stdio: ['ignore', log, log] });
  closeSync(log);
  const closed = once(child, 'close');
  for (let i = 0; i < 300; i += 1) {
    assert.equal(child.exitCode, null, 'the server stopped by itself');
    if ((await fetch(`${origin}/api/v1/health`).catch(() => null))?.ok) break;
    await sleep(100);
  }
  return async () => {
    child.kill('SIGTERM');
    const [code] = await closed;
    assert.equal(code, 0);
  };
}

async function ask(session, method, path, body) {
  const answer = await fetch(`${origin}/api/v1${path}`, {
    method,
    headers: { origin, ...(session.cookie && { cookie: session.cookie }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const set = answer.headers.getSetCookie().find(cookie => cookie.startsWith('mijhar_session='));
  if (set) session.cookie = set.split(';')[0];
  const text = await answer.text();
  let read;
  try { read = text && JSON.parse(text); } catch { read = text; }
  return { status: answer.status, body: read };
}

async function make(session, path, body) {
  const made = await ask(session, 'POST', path, body);
  assert.ok([200, 201].includes(made.status), `POST ${path}: ${made.status} ${JSON.stringify(made.body)}`);
  return made.body;
}

const byStatus = {
  version: 1, table: 'orders', joins: [], computed: [], conditions: [], measures: [{ fn: 'count', as: 'n' }],
  breakdowns: [{ column: { table: 'orders', name: 'status' }, bucket: null, as: 'status' }], columns: [],
  sort: [{ by: { result: 'status' }, dir: 'asc' }], limit: null,
};
const EXPECTED = JSON.stringify({ paid: 300, returned: 300, sent: 300 });
const question = (folder, database, builder, title = 'Orders by status') => ({
  folder_id: folder, title, chart_type: 'bar', project_id: database, sql_query: '', rows_sql: null, builder,
  visual_config: { x: 'status', y: ['n'] }, filters: [],
});
/// The rows of an answer as `{ status: count }`, whichever way a row is written.
const rowsOf = body => JSON.stringify(Object.fromEntries((body?.rows ?? []).map(row => (Array.isArray(row) ? [row[0], Number(row[1])] : [row.status, Number(row.n)]))));
const code = answer => (answer.status < 300 ? String(answer.status) : `${answer.status} ${answer.body?.code ?? ''}`.trim());

const people = { admin: {}, builder: {}, viewer: {} };
const { admin, builder, viewer } = people;
let databases = {};
let folder;
let board;

async function fill() {
  await make(admin, '/auth/setup', { email: 'admin@example.invalid', name: 'Admin', password: 'generated-admin-word' });
  const limits = { max_connections: 2, max_rows: 5000, max_bytes: 1048576, query_timeout_ms: 8000, is_active: true };
  const from = async (name, kind, env_url_key, db_name) =>
    (await make(admin, '/admin/projects', { name, slug: kind, kind, env_url_key, connection: null, db_name, ...limits })).id;
  databases = {
    postgres: await from('Shop on PostgreSQL', 'postgres', 'SALES_DB_URL', 'public'),
    sqlite: await from('Shop on SQLite', 'sqlite', 'SALES_DB_FILE', 'main'),
    mysql: await from('Shop on MySQL', 'mysql', 'SALES_MY_URL', 'shop'),
  };
  folder = (await make(admin, '/admin/folders', { parent_id: null, name: 'Sales', sort_order: 0 })).id;
  board = (await make(admin, '/admin/dashboards', { folder_id: folder, title: 'Orders', description: '', filters: [] })).id;
  for (const [who, can_build] of [['builder', true], ['viewer', false]]) {
    const role = await make(admin, '/admin/roles', {
      name: can_build ? 'Builds and browses' : 'Views and browses', folders: [{ folder_id: folder, can_build }],
      databases: Object.values(databases).map(project_id => ({ project_id, builder_only: true })),
    });
    const user = await make(admin, '/admin/users', { email: `${who}@example.invalid`, name: who, role_id: role.id });
    const password = 'generated-person-word';
    assert.equal((await ask(admin, 'PUT', `/admin/users/${user.id}/password`, { password })).status, 204);
    await make(people[who], '/auth/password', { email: `${who}@example.invalid`, password });
  }
}

/// What each person may do on each database, asked the way the pages ask it.
async function may() {
  const all = {};
  for (const [who, session] of Object.entries(people)) {
    for (const [kind, id] of Object.entries(databases)) {
      const row = { browse: code(await ask(session, 'GET', `/projects/${id}/tables/orders/rows?page=1&per_page=20`)) };
      const built = await ask(session, 'POST', `/projects/${id}/preview-sql`, { builder: byStatus, filters: [], values: {} });
      row.ask = code(built);
      if (built.status === 200 && rowsOf(built.body) !== EXPECTED) row.ask += ` rows ${JSON.stringify(built.body).slice(0, 300)}`;
      row.write_sql = code(await ask(session, 'POST', `/projects/${id}/preview-sql`, { sql: 'SELECT 1 AS one', filters: [], values: {} }));
      // The page writes an admin's SQL itself, so the walks try an admin's save.
      const saved = who === 'admin' ? null : await ask(session, 'POST', '/admin/questions', question(folder, id, byStatus, `${who} on ${kind}`));
      row.save = saved ? code(saved) : 'in the walks';
      if (saved?.status === 201) row.id = saved.body.id;
      all[`${who} ${kind}`] = row;
    }
  }
  return all;
}

function show(all) {
  for (const [key, row] of Object.entries(all)) {
    console.log(`  ${key.padEnd(18)} browse ${row.browse.padEnd(6)} ask ${row.ask.padEnd(34)} write SQL ${row.write_sql.padEnd(24)} save ${row.save}`);
  }
}

function pictures(stage, who, ...paths) {
  const password = who === 'admin' ? 'generated-admin-word' : 'generated-person-word';
  console.log(execFileSync('python3', ['-u', 'qa/screens.py', origin, `shots/${stage}`, `${who}@example.invalid`, password, ...paths], { encoding: 'utf8' }));
}

/// An admin presses "Save question" in the editor without changing anything.
async function saveAsIs(stage) {
  const ids = Object.values(kept).map(({ question: id }) => String(id));
  console.log(execFileSync('python3', ['-u', 'qa/save.py', origin, `shots/${stage}`, 'admin@example.invalid', 'generated-admin-word', ...ids], { encoding: 'utf8' }));
  for (const [key, answer] of Object.entries(await answers())) {
    if (key.endsWith('question')) console.log(`      ${key} then answers ${code(answer)} ${rowsOf(answer.body) === EXPECTED ? 'with the right rows' : ''}`);
  }
}

const health = () => spawnSync(fresh, ['healthcheck'], { env: settings, encoding: 'utf8' });

console.log('\n== The published server');
let stop = await serve(published);
await fill();
const before = await may();
show(before);
const written = (await ask(admin, 'GET', '/admin/roles')).body.filter(role => !role.is_admin);
const roleFor = name => written.find(role => role.name === name).id;
const rolePage = `/settings/people/roles/${roleFor('Builds and browses')}`;
pictures('1-published', 'admin', rolePage);
await stop();

console.log('\n== The new server on the same database');
stop = await serve(fresh);
say(health().status === 0, `healthcheck answers 0 while the server runs`);
const after = await may();
show(after);
for (const kind of Object.keys(databases)) {
  const [was, now] = [before[`builder ${kind}`], after[`builder ${kind}`]];
  say(now.ask === '200' && now.save === '201', `${kind}: who builds in a folder asks and saves`);
  say(now.write_sql.startsWith('403'), `${kind}: and writes no SQL`);
  say(JSON.stringify(after[`viewer ${kind}`]) === JSON.stringify(before[`viewer ${kind}`]), `${kind}: for who only views, nothing changed`);
  if (kind === 'mysql') say(JSON.stringify({ ...now, id: 0 }) === JSON.stringify({ ...was, id: 0 }), 'mysql: nothing changed for who builds');
  else say(was.ask !== '200' && was.save !== '201', `${kind}: before the upgrade the same person could do neither`);
}
const kept = {};
for (const kind of ['postgres', 'sqlite']) {
  const { folder_id, filters, ...card } = question(folder, databases[kind], byStatus, `Orders on ${kind}`);
  const made = await make(builder, '/admin/widgets', { ...card, dashboard_id: board, tab_id: null, body: null, position: 0, width: 12, height: 2 });
  kept[kind] = { question: after[`builder ${kind}`].id, card: made.id };
}
async function answers() {
  const all = {};
  for (const [kind, { question: id, card }] of Object.entries(kept)) {
    all[`${kind} question`] = await ask(viewer, 'POST', `/questions/${id}/run`, { filters: {} });
    all[`${kind} card`] = await ask(viewer, 'POST', `/widgets/${card}/run`, { filters: {} });
  }
  return all;
}
const made = await answers();
for (const [key, answer] of Object.entries(made)) say(rowsOf(answer.body) === EXPECTED, `${key}: ${code(answer)} ${rowsOf(answer.body)}`);
const editors = [`/questions/${kept.postgres.question}/edit`, `/questions/${kept.sqlite.question}/edit`];
pictures('2-new', 'admin', rolePage, `/dashboards/${board}`);
pictures('2-new-builder', 'builder', `/questions/${kept.postgres.question}`, ...editors);
await stop();
const down = health();
say(down.status !== 0, `healthcheck fails once the server stopped (${down.status}: ${down.stderr.trim().slice(0, 120)})`);

console.log('\n== Back on the published server, same database');
stop = await serve(published);
const back = await answers();
for (const [key, answer] of Object.entries(back)) say(rowsOf(answer.body) === EXPECTED, `${key} still answers: ${code(answer)}`);
const edit = (id, database) => ask(builder, 'PUT', `/admin/questions/${id}`, question(folder, database, { ...byStatus, limit: 10 }));
for (const [kind, { question: id }] of Object.entries(kept)) {
  console.log(`      ${kind}: editing it in the builder there answers ${code(await edit(id, databases[kind]))}`);
}
pictures('3-back', 'admin', `/dashboards/${board}`, `/questions/${kept.postgres.question}`, ...editors);
await saveAsIs('3-back');
await stop();

console.log('\n== The new server again');
stop = await serve(fresh);
await saveAsIs('4-new-again');
for (const [kind, { question: id }] of Object.entries(kept)) {
  const edited = await edit(id, databases[kind]);
  say(edited.status === 200, `${kind}: editing it works again (${code(edited)})`);
}
await stop();
console.log(failed ? `\n${failed} WRONG` : '\nALL AS EXPECTED');
exit(failed ? 1 : 0);
