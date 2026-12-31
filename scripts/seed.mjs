// Does what a Dify user does, through Dify's console API and each app's own
// service API: set up, install model providers, build apps, run them. Dify
// computes every token and price itself. All names and texts are invented.
import { writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { say, check, finish } from './lib.mjs';

const ORIGIN = 'http://127.0.0.1';
const ADMIN = { email: 'admin@example.com', name: 'Test Admin', password: env.ADMIN_PASSWORD };
const cookies = new Map();

async function call(method, path, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  else {
    headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = [...cookies].find(([k]) => k.endsWith('csrf_token'))?.[1];
    if (csrf) headers['x-csrf-token'] = csrf;
  }
  const answer = await fetch(`${ORIGIN}${path}`, { method, headers, body: body && JSON.stringify(body) });
  for (const line of answer.headers.getSetCookie()) {
    const [pair] = line.split(';');
    cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
  }
  const text = await answer.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a stream */ }
  return { status: answer.status, ok: answer.ok, json, text };
}
async function must(method, path, body, token) {
  const got = await call(method, path, body, token);
  if (!got.ok) throw new Error(`${method} ${path}: ${got.status} ${got.text.slice(0, 600)}`);
  return got.json ?? got.text;
}

// ---- set up Dify ----
for (let i = 0; ; i += 1) {
  const got = await call('GET', '/console/api/setup').catch(() => ({ ok: false }));
  if (got.ok) break;
  if (i > 150) throw new Error('Dify did not come up');
  await sleep(2000);
}
await must('POST', '/console/api/setup', { email: ADMIN.email, name: ADMIN.name, password: ADMIN.password, language: 'en-US' });
await must('POST', '/console/api/login', { email: ADMIN.email, password: Buffer.from(ADMIN.password).toString('base64'), remember_me: true });

// ---- model providers, from Dify's marketplace ----
const PLUGINS = ['openai', 'moonshot', 'openai_api_compatible'];
const ids = [];
for (const name of PLUGINS) ids.push((await (await fetch(`https://marketplace.dify.ai/api/v1/plugins/langgenius/${name}`)).json()).data.plugin.latest_package_identifier);
say('plugins:', ids.map(i => i.split('@')[0]).join(', '));
const install = await must('POST', '/console/api/workspaces/current/plugin/install/marketplace', { plugin_unique_identifiers: ids });
for (let i = 0; !install.all_installed; i += 1) {
  const { task } = await must('GET', `/console/api/workspaces/current/plugin/tasks/${install.task_id}`);
  if (task.status === 'success') break;
  if (task.status === 'failed' || i > 120) throw new Error(`plugins: ${JSON.stringify(task).slice(0, 900)}`);
  await sleep(3000);
}
const provider = name => `langgenius/${name}/${name}`;
const base = `/console/api/workspaces/current/model-providers`;
await must('POST', `${base}/${provider('openai')}/credentials`, { name: 'test', credentials: { openai_api_key: 'sk-not-a-real-key', openai_api_base: 'http://fake-llm:8000', api_protocol: 'chat' } });
await must('POST', `${base}/${provider('moonshot')}/credentials`, { name: 'test', credentials: { api_key: 'sk-not-a-real-key', endpoint_url: 'http://fake-llm:8000/v1' } });
await must('POST', `${base}/${provider('openai_api_compatible')}/models/credentials`, { name: 'test', model: 'local-llama', model_type: 'llm', credentials: { api_key: 'sk-not-a-real-key', endpoint_url: 'http://fake-llm:8000/v1', mode: 'chat', context_size: '8192', max_tokens_to_sample: '4096' } });
check('three model providers accept the stand-in model server', true);
// As most installations do: a default model, which Dify also uses on its own
// (to name a conversation, for instance).
await must('POST', '/console/api/workspaces/current/default-model', { model_settings: [{ model_type: 'llm', provider: provider('openai'), model: 'gpt-4o-mini' }] });
// Dify's own statistics are cut by the account's time zone.
await must('POST', '/console/api/account/timezone', { timezone: 'UTC' });

// ---- apps ----
const MODELS = {
  mini: { provider: provider('openai'), name: 'gpt-4o-mini', mode: 'chat', completion_params: {} },
  big: { provider: provider('openai'), name: 'gpt-4.1', mode: 'chat', completion_params: {} },
  kimi: { provider: provider('moonshot'), name: 'kimi-k3', mode: 'chat', completion_params: {} },
  local: { provider: provider('openai_api_compatible'), name: 'local-llama', mode: 'chat', completion_params: {} },
};
const off = { enabled: false };
const node = (id, data, extra = {}) => ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { desc: '', ...data }, ...extra });
const llm = (id, title, model, query, more = {}, extra = {}) => node(id, {
  type: 'llm', title, model: MODELS[model], prompt_template: [{ role: 'user', text: query }],
  context: { enabled: false, variable_selector: [] }, vision: off, ...more,
}, extra);
const start = node('start', { type: 'start', title: 'Start', variables: [{ label: 'q', variable: 'q', type: 'paragraph', required: true, max_length: 4000, options: [] }] });
const edge = (source, target, data = {}, handle = 'source') => ({ id: `${source}-${handle}-${target}`, type: 'custom', source, sourceHandle: handle, target, targetHandle: 'target', data: { isInIteration: false, isInLoop: false, ...data } });
const chain = ids => ids.slice(1).map((target, i) => edge(ids[i], target));
const dsl = (name, mode, nodes, edges) => ({
  app: { name, mode, icon: '🤖', icon_background: '#FFEAD5', description: '', use_icon_as_answer_icon: false },
  kind: 'app', version: '0.3.1', dependencies: [],
  workflow: { conversation_variables: [], environment_variables: [], features: {}, graph: { nodes, edges } },
});
const end = from => node('end', { type: 'end', title: 'End', outputs: [{ variable: 'answer', value_type: 'string', value_selector: [from, 'text'] }] });
const retry = { retry_config: { retry_enabled: true, max_retries: 2, retry_interval: 100 } };
const Q = '{{#start.q#}}';

const APPS = {
  'Support triage': dsl('Support triage', 'workflow', [start, llm('classify', 'Classify', 'mini', Q), llm('reply', 'Draft reply', 'big', Q), end('reply')], chain(['start', 'classify', 'reply', 'end'])),
  'Contract review': dsl('Contract review', 'workflow', [start,
    node('parts', { type: 'code', title: 'Split', code_language: 'python3', code: 'def main() -> dict:\n    return {"result": [1, 2, 3, 4]}\n', variables: [], outputs: { result: { type: 'array[number]', children: null } } }),
    node('each', { type: 'iteration', title: 'Each part', iterator_selector: ['parts', 'result'], iterator_input_type: 'array[number]', output_selector: ['clause', 'text'], output_type: 'array[string]', start_node_id: 'eachstart', is_parallel: false, parallel_nums: 4, error_handle_mode: 'terminated' }),
    { id: 'eachstart', type: 'custom-iteration-start', parentId: 'each', position: { x: 0, y: 0 }, data: { type: 'iteration-start', title: '', desc: '', isInIteration: true } },
    llm('clause', 'Read a clause', 'big', Q, { isInIteration: true, iteration_id: 'each' }, { parentId: 'each' }),
    node('end', { type: 'end', title: 'End', outputs: [{ variable: 'answer', value_type: 'array[string]', value_selector: ['each', 'output'] }] })],
  [...chain(['start', 'parts', 'each', 'end']), edge('eachstart', 'clause', { isInIteration: true, iteration_id: 'each' })]),
  'Research agent': dsl('Research agent', 'workflow', [start,
    node('loop', { type: 'loop', title: 'Keep looking', loop_count: 9, start_node_id: 'loopstart', logical_operator: 'and', break_conditions: [], loop_variables: [] }),
    { id: 'loopstart', type: 'custom-loop-start', parentId: 'loop', position: { x: 0, y: 0 }, data: { type: 'loop-start', title: '', desc: '', isInLoop: true } },
    llm('search', 'Search step', 'big', Q, { isInLoop: true, loop_id: 'loop' }, { parentId: 'loop' }),
    node('end', { type: 'end', title: 'End', outputs: [] })],
  [...chain(['start', 'loop', 'end']), edge('loopstart', 'search', { isInLoop: true, loop_id: 'loop' })]),
  'Flaky summarizer': dsl('Flaky summarizer', 'workflow', [start, llm('sum', 'Summarize', 'mini', Q, retry), end('sum')], chain(['start', 'sum', 'end'])),
  'Report writer': dsl('Report writer', 'advanced-chat', [start,
    llm('outline', 'Outline', 'big', `${Q} {{#sys.query#}}`), llm('write', 'Write', 'kimi', `${Q} {{#sys.query#}}`),
    node('answer', { type: 'answer', title: 'Answer', answer: '{{#write.text#}}', variables: [] })],
  chain(['start', 'outline', 'write', 'answer'])),
};
const made = {};
for (const [name, app] of Object.entries(APPS)) {
  if (name === 'Report writer') app.workflow.graph.nodes[0].data.variables[0].required = false;
  const got = await must('POST', '/console/api/apps/imports', { mode: 'yaml-content', yaml_content: JSON.stringify(app) });
  if (!got.app_id) throw new Error(`${name}: ${JSON.stringify(got)}`);
  await must('POST', `/console/api/apps/${got.app_id}/workflows/publish`, {});
  made[name] = { id: got.app_id, token: (await must('POST', `/console/api/apps/${got.app_id}/api-keys`, {})).token };
}
// Two basic chat apps: they have no workflow, only messages.
for (const [name, model] of [['FAQ bot', 'kimi'], ['Desk helper', 'local']]) {
  const app = { app: { name, mode: 'chat', icon: '🤖', icon_background: '#FFEAD5', description: '', use_icon_as_answer_icon: false }, kind: 'app', version: '0.3.1', dependencies: [],
    model_config: { model: MODELS[model], prompt_type: 'simple', pre_prompt: '', user_input_form: [], opening_statement: '', agent_mode: { enabled: false, tools: [] } } };
  const got = await must('POST', '/console/api/apps/imports', { mode: 'yaml-content', yaml_content: JSON.stringify(app) });
  if (!got.app_id) throw new Error(`${name}: ${JSON.stringify(got)}`);
  made[name] = { id: got.app_id, chat: true, token: (await must('POST', `/console/api/apps/${got.app_id}/api-keys`, {})).token };
}
check('seven apps are built and published', Object.keys(made).length === 7);

// ---- traffic ----
let state = 20261230;
const random = () => { state = (state * 48271) % 2147483647; return state / 2147483647; };
const between = (low, high) => Math.floor(low + random() * (high - low));
const sent = [];
let n = 0;
async function run(name, marks = '') {
  const app = made[name];
  n += 1;
  const q = `Generated test request. id=r${n} in=${between(500, 6000)} out=${between(60, 900)} ${marks}`;
  const got = name === 'Report writer' || app.chat
    ? await call('POST', '/v1/chat-messages', { inputs: name === 'Report writer' ? { q } : {}, query: q, response_mode: 'blocking', user: `user-${n % 5}` }, app.token)
    : await call('POST', '/v1/workflows/run', { inputs: { q }, response_mode: 'blocking', user: `user-${n % 5}` }, app.token);
  sent.push({ name, n, q, status: got.status, state: got.json?.data?.status ?? null, said: got.ok ? '' : got.text.slice(0, 200) });
}
const PLAN = [['Support triage', 24], ['Contract review', 5], ['Research agent', 4], ['Flaky summarizer', 10], ['Report writer', 8], ['FAQ bot', 16], ['Desk helper', 5]];
const queue = [];
for (const [name, count] of PLAN) for (let i = 0; i < count; i += 1) {
  const marks = name === 'Flaky summarizer' ? (i % 3 === 0 ? 'flaky=1' : i % 5 === 4 ? 'fail' : '')
    : name === 'Support triage' && i % 8 === 7 ? 'fail'
    : name === 'Research agent' ? (i === 0 ? 'slow=4' : 'slow=0.3') : '';
  queue.push([name, marks]);
}
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => { while (next < queue.length) await run(...queue[next++]); }));
const summary = {};
for (const s of sent) summary[`${s.name} ${s.status} ${s.state ?? ''}`] = (summary[`${s.name} ${s.status} ${s.state ?? ''}`] ?? 0) + 1;
say('runs sent:', JSON.stringify(summary));
for (const s of sent.filter(s => s.status >= 400).slice(0, 4)) say('refused:', s.name, s.said);

// Test runs from the editor cost money too: a whole draft run and one single step.
const draft = await call('POST', `/console/api/apps/${made['Support triage'].id}/workflows/draft/run`, { inputs: { q: 'id=draft in=900 out=100' }, files: [] });
const step = await call('POST', `/console/api/apps/${made['Support triage'].id}/workflows/draft/nodes/classify/run`, { inputs: { '#start.q#': 'id=step in=700 out=50' }, query: '', files: [] });
say('editor test run:', draft.status, '| single step:', step.status, step.ok ? '' : step.text.slice(0, 300));
// Dify writes run records in the background.
await sleep(20000);
// Dify's own figures for today, app by app, before any row is copied.
const stamp = back => `${new Date(Date.now() - back * 86400000).toISOString().slice(0, 10)} 00:00`;
const range = `?start=${encodeURIComponent(stamp(1))}&end=${encodeURIComponent(stamp(-2))}`;
const own = {};
for (const [name, app] of Object.entries(made)) {
  const base = `/console/api/apps/${app.id}`;
  const flow = !app.chat && name !== 'Report writer';
  own[name] = flow
    ? { runs: (await call('GET', `${base}/workflow/statistics/daily-conversations${range}`)).json, tokens: (await call('GET', `${base}/workflow/statistics/token-costs${range}`)).json }
    : { costs: (await call('GET', `${base}/statistics/token-costs${range}`)).json };
  say(`Dify's own figures, ${name}:`, JSON.stringify(own[name]));
}
writeFileSync('out/seed.json', JSON.stringify({ apps: Object.fromEntries(Object.entries(made).map(([name, a]) => [name, a.id])), sent, own }, null, 1));
finish();
