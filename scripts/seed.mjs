// Makes teams, users and keys through LiteLLM's management API and sends a few
// hundred requests through the proxy, so that LiteLLM computes every figure
// itself. All names are invented.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { PROXY, psql, rows, say, today, check, finish } from './lib.mjs';

const MASTER = env.LITELLM_MASTER_KEY;
async function api(method, path, body, key = MASTER) {
  const answer = await fetch(`${PROXY}${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 500)}`);
  return JSON.parse(text);
}
// A repeatable random sequence, so two runs send the same traffic.
let state = 20261230;
const random = () => { state = (state * 48271) % 2147483647; return state / 2147483647; };
const between = (low, high) => Math.floor(low + random() * (high - low));
const pick = weighted => { let at = random() * weighted.reduce((sum, [, w]) => sum + w, 0); return weighted.find(([, w]) => (at -= w) <= 0)?.[0] ?? weighted[0][0]; };
const mock = { allow_client_mock_response: true };

const teams = {};
for (const name of ['Support', 'Search', 'Marketing', 'Research', 'Pilot']) teams[name] = (await api('POST', '/team/new', { team_alias: name, metadata: mock })).team_id;
const users = ['support-agent', 'search-engineer', 'content-writer', 'research-analyst', 'build-robot'];
for (const user_id of users) await api('POST', '/user/new', { user_id, user_role: 'internal_user', auto_create_key: false });
for (const [user_id, team] of [['support-agent', 'Support'], ['search-engineer', 'Search'], ['content-writer', 'Marketing'], ['research-analyst', 'Research']]) {
  await api('POST', '/team/member_add', { team_id: teams[team], member: { role: 'user', user_id } });
}

// [alias, team, user, share of traffic, models with weights]
const big = [['claude-sonnet-4-5', 5], ['gpt-4o', 3], ['gpt-5', 2]];
const small = [['gpt-4o-mini', 5], ['claude-haiku-4-5', 3], ['gemini-2.5-flash', 4]];
const PLAN = [
  ['support-chatbot', 'Support', null, 18, [...small, ['gpt-4o', 3]]],
  ['support-triage', 'Support', 'support-agent', 8, small],
  ['search-ranking', 'Search', 'search-engineer', 12, big],
  ['search-indexer', 'Search', null, 10, [['gemini-2.5-flash', 3], ['gpt-4o', 2], ['claude-sonnet-4-5', 2]]],
  ['marketing-content', 'Marketing', 'content-writer', 8, [['gpt-4o', 3], ['claude-sonnet-4-5', 2], ['gpt-4o-mini', 2]]],
  ['old-summarizer', 'Marketing', null, 5, [['claude-haiku-4-5', 2], ['gpt-4o', 1]]],
  ['research-notebooks', 'Research', 'research-analyst', 7, [['gpt-5', 4], ['claude-sonnet-4-5', 2]]],
  [null, 'Research', null, 3, big],
  ['pilot-bot', 'Pilot', null, 3, small],
  ['ci-tests', null, 'build-robot', 6, small],
  ['intern-sandbox', null, null, 4, [...small, ['gpt-5', 1]]],
];
const keys = [];
for (const [alias, team, user, share, models] of PLAN) {
  const made = await api('POST', '/key/generate', { ...(alias && { key_alias: alias }), ...(team && { team_id: teams[team] }), ...(user && { user_id: user }), metadata: mock });
  keys.push({ alias, team, user, share, models, key: made.key, hash: createHash('sha256').update(made.key).digest('hex') });
}
keys.push({ alias: 'master key', team: null, user: null, share: 1, models: small, key: MASTER });

// What this client saw itself: the proxy's own price header on each answer.
const sent = [];
async function ask(plan) {
  const { key, model, fail, input, output } = plan;
  const body = { model, messages: [{ role: 'user', content: 'Generated test request.' }] };
  if (fail) body.mock_response = `litellm.${fail}`;
  else if (input) body.mock_response = { model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Mock answer.' } }], usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output } };
  const answer = await fetch(`${PROXY}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${key.key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await answer.json().catch(() => ({}));
  sent.push({ alias: key.alias, team: key.team, user: key.user, model, ok: answer.ok, status: answer.status, cost: Number(answer.headers.get('x-litellm-response-cost') ?? 0), prompt: json.usage?.prompt_tokens ?? 0, completion: json.usage?.completion_tokens ?? 0, input, output });
}
const queue = [];
for (let i = 0; i < 640; i += 1) {
  const key = pick(keys.map(k => [k, k.share]));
  const model = pick(key.models);
  const fail = random() < (model === 'claude-sonnet-4-5' ? 0.11 : model === 'gpt-5' ? 0.08 : 0.03) ? pick([['RateLimitError', 5], ['InternalServerError', 2], ['ContextWindowExceededError', 1]]) : null;
  const [input, output] = [between(600, 9000), between(80, 1400)];
  // The master key has no metadata, so it cannot ask for its own answer: it gets the config's (10 + 20 tokens).
  queue.push(key.alias === 'master key' ? { key, model } : { key, model, fail, input, output });
}
let next = 0;
await Promise.all(Array.from({ length: 12 }, async () => { while (next < queue.length) await ask(queue[next++]); }));

// Two requests for a model that does not exist, to see what LiteLLM records.
for (let i = 0; i < 2; i += 1) await ask({ key: keys[0], model: 'no-such-model' });
const unknown = sent.splice(-2);
say('unknown model answers:', unknown.map(s => s.status).join(' '));

const ok = sent.filter(s => s.ok);
check('every request that was meant to succeed did', ok.length === queue.filter(q => !q.fail).length, `${ok.length} of ${queue.length}; statuses ${JSON.stringify(sent.reduce((m, s) => ({ ...m, [s.status]: (m[s.status] ?? 0) + 1 }), {}))}`);
check('the proxy answered with the token counts that were asked', ok.filter(s => s.input).every(s => s.prompt === s.input && s.completion === s.output));
check('the proxy priced every successful request', ok.every(s => s.cost > 0));
const info = await api('GET', '/model/info');
const price = Object.fromEntries(info.data.map(m => [m.model_name, [m.model_info.input_cost_per_token, m.model_info.output_cost_per_token]]));
say('prices per token [input, output]:', JSON.stringify(price));
const listed = ok.reduce((sum, s) => sum + s.prompt * price[s.model][0] + s.completion * price[s.model][1], 0);
const header = ok.reduce((sum, s) => sum + s.cost, 0);
check('the price headers equal tokens times LiteLLM’s list price', Math.abs(listed - header) < 0.001, `headers ${header.toFixed(6)}, list ${listed.toFixed(6)}`);

// A stored hash must not open the proxy.
const asHash = await fetch(`${PROXY}/v1/models`, { headers: { authorization: `Bearer ${keys[0].hash}` } });
check('a key hash is refused as a key', asHash.status === 401, `${asHash.status}`);

// Wait for the writer: the daily table holds every request, then stays still.
const counted = () => psql('SELECT COALESCE(sum(api_requests),0) || \' \' || COALESCE(sum(spend),0) FROM "LiteLLM_DailyUserSpend";');
let before = '';
for (let i = 0; i < 40; i += 1) {
  await sleep(6000);
  const now = counted();
  if (now === before && Number(now.split(' ')[0]) >= sent.length) break;
  before = now;
}
say('daily user table (requests, spend):', counted(), '| sent:', sent.length, '| client cost:', header.toFixed(6));

// What lands in which daily table, per kind of key.
say('\n== which daily table gets which request ==');
say('key | team | user | sent | DailyUserSpend requests (user_id values) | DailyTeamSpend requests | SpendLogs rows');
for (const k of keys.filter(k => k.hash)) {
  const mine = sent.filter(s => s.alias === k.alias).length;
  const u = psql(`SELECT COALESCE(sum(api_requests),0) || ' (' || COALESCE(string_agg(DISTINCT quote_nullable(user_id), ','), 'no rows') || ')' FROM "LiteLLM_DailyUserSpend" WHERE api_key = '${k.hash}';`);
  const t = psql(`SELECT COALESCE(sum(api_requests),0) FROM "LiteLLM_DailyTeamSpend" WHERE api_key = '${k.hash}';`);
  const l = psql(`SELECT count(*) FROM "LiteLLM_SpendLogs" WHERE api_key = '${k.hash}';`);
  say(`${k.alias ?? '(no alias)'} | ${k.team ?? '-'} | ${k.user ?? '-'} | ${mine} | ${u} | ${t} | ${l}`);
}
say('rows whose key is not one of the generated keys:');
say(psql(`SELECT api_key, user_id, model, model_group, custom_llm_provider, api_requests, failed_requests, spend FROM "LiteLLM_DailyUserSpend" WHERE api_key NOT IN (${keys.filter(k => k.hash).map(k => `'${k.hash}'`).join(',')});`));
say('model / model_group / provider / endpoint combinations in DailyUserSpend:');
say(psql('SELECT model, model_group, custom_llm_provider, endpoint, sum(api_requests), sum(failed_requests) FROM "LiteLLM_DailyUserSpend" GROUP BY 1,2,3,4 ORDER BY 1,2;'));
for (const table of ['LiteLLM_DailyUserSpend', 'LiteLLM_DailyTeamSpend']) say(`${table}: requests, spend, rows without a team_id/user_id:`, psql(`SELECT sum(api_requests), sum(spend), count(*) FILTER (WHERE COALESCE(${table.includes('Team') ? 'team_id' : 'user_id'}, '') = '') FROM "${table}";`));

// Budgets are set after the traffic, around what each team has spent.
const spent = Object.fromEntries(rows('SELECT team_alias, spend FROM "LiteLLM_TeamTable"').map(t => [t.team_alias, t.spend]));
for (const [name, share, duration] of [['Support', 0.92, '30d'], ['Search', 1.08, '30d'], ['Marketing', 0.35, null], ['Pilot', 0.5, null]]) {
  await api('POST', '/team/update', { team_id: teams[name], max_budget: Number((spent[name] / share).toFixed(2)), ...(duration && { budget_duration: duration }) });
}
// Keys a security look has to find: a huge budget without a team, a budget set
// through a budget template, and keys filed under the Admin UI's own team.
const made = {};
const make = async (name, body) => {
  try { made[name] = await api('POST', '/key/generate', body); say(`key ${name}: made`); }
  catch (error) { say(`key ${name}: LiteLLM refused it: ${String(error.message).slice(0, 200)}`); }
};
const template = await api('POST', '/budget/new', { max_budget: 500000 });
await make('million', { key_alias: 'huge-budget', max_budget: 1000000 });
await make('template', { key_alias: 'template-budget', budget_id: template.budget_id, team_id: teams.Marketing });
await make('hidden-huge', { team_id: 'litellm-dashboard', duration: '24h', max_budget: 1000000 });
await make('hidden-long', { team_id: 'litellm-dashboard', duration: '30d', max_budget: 1 });
await make('hidden-open', { team_id: 'litellm-dashboard' });
const gone = keys.find(k => k.alias === 'old-summarizer');
const goneInfo = (await api('GET', `/key/info?key=${gone.hash}`)).info;

// A key and a team are deleted: their spend must stay readable.
await api('POST', '/key/delete', { keys: [keys.find(k => k.alias === 'old-summarizer').key] });
await api('POST', '/team/delete', { team_ids: [teams.Pilot] });

// LiteLLM's own figures for today, before any row is copied to earlier days.
async function activity(path) {
  const results = [];
  let meta = null;
  for (let page = 1; ; page += 1) {
    const got = await api('GET', `${path}?start_date=${today}&end_date=${today}&page=${page}&page_size=1000`);
    results.push(...got.results);
    meta = meta ? Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, typeof v === 'number' ? v + (got.metadata[k] ?? 0) : v])) : got.metadata;
    if (!got.metadata.has_more) return { meta, results };
  }
}
const own = { user: await activity('/user/daily/activity'), team: await activity('/team/daily/activity') };
own.globalSpend = await api('GET', '/global/spend').catch(e => ({ error: String(e) }));
own.globalTeams = await api('GET', '/global/spend/teams').catch(e => ({ error: String(e) }));
own.teamInfo = {};
for (const name of ['Support', 'Search', 'Marketing', 'Research']) {
  const t = (await api('GET', `/team/info?team_id=${teams[name]}`)).team_info;
  own.teamInfo[name] = { spend: t.spend, max_budget: t.max_budget, budget_duration: t.budget_duration };
}
own.keyList = (await api('GET', '/key/list?return_full_object=true&size=100&include_team_keys=true')).keys;
own.hiddenInfo = {};
for (const [name, k] of Object.entries(made).filter(([n]) => n.startsWith('hidden'))) own.hiddenInfo[name] = (await api('GET', `/key/info?key=${createHash('sha256').update(k.key).digest('hex')}`)).info;
own.goneInfo = goneInfo;
// /key/list does not carry a budget that comes from a template; ask for it.
own.templateBudget = (await api('POST', '/budget/info', { budgets: [template.budget_id] }))[0];
own.templateInfo = (await api('GET', `/key/info?key=${createHash('sha256').update(made.template.key).digest('hex')}`)).info;
writeFileSync('out/seed.json', JSON.stringify({ today, teams, keys: keys.filter(k => k.hash).map(({ alias, hash }) => ({ alias, hash })), sent, unknown: unknown.map(u => u.status), own, price }, null, 1));
finish();
