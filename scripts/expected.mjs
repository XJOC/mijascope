// Each card's figure worked out a second way: the rows are read as they are, by
// the owner of the database, and added up here without the cards' SQL.
import { day, rows } from './lib.mjs';

export const load = () => ({
  apps: rows('SELECT id, name FROM apps'),
  runs: rows('SELECT id, app_id, created_at, status, total_steps, elapsed_time, total_tokens, triggered_from FROM workflow_runs'),
  steps: rows(`SELECT id, app_id, workflow_run_id, workflow_id, node_id, node_type, title, status, created_at, execution_metadata, process_data FROM workflow_node_executions`),
  messages: rows('SELECT id, app_id, workflow_run_id, created_at, status, invoke_from, provider_response_latency, message_tokens, answer_tokens, total_price, currency, model_provider, model_id FROM messages'),
});

const sum = (list, f) => list.reduce((total, r) => total + Number(f(r) ?? 0), 0);
const round = (x, digits) => { const k = 10 ** digits; return Math.round((x + Number.EPSILON) * k) / k; };
const group = (list, key) => list.reduce((map, r) => map.set(key(r), [...(map.get(key(r)) ?? []), r]), new Map());
const back = text => (text?.startsWith('@day:') ? day(Number(text.slice(5))) : text);
const slice = at => at.slice(0, 16).replace('T', ' ');
const money = currency => currency || 'Unknown';
const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// The cards list USD before RMB: currencies in reverse alphabetical order.
const byCurrency = (a, b) => text(b, a);
const short = provider => (provider ?? '').replace(/^.*\//, '');

export function expected(raw, filters) {
  const [start, end, app] = [back(filters.start?.[0]), back(filters.end?.[0]), filters.app?.[0]?.toLowerCase()];
  const ids = new Set(raw.apps.filter(a => a.name.toLowerCase() === app).map(a => a.id));
  const kept = r => (!start || r.created_at.slice(0, 10) >= start) && (!end || r.created_at.slice(0, 10) <= end) && (!app || ids.has(r.app_id));
  const name = id => raw.apps.find(a => a.id === id)?.name ?? 'Deleted app';
  const meta = s => JSON.parse(s.execution_metadata);
  const steps = raw.steps.filter(kept);
  const calls = [
    ...steps.filter(s => s.execution_metadata?.includes('"total_price"') && !['iteration', 'loop'].includes(s.node_type)).map(s => ({
      app_id: s.app_id, run_id: s.workflow_run_id, created_at: s.created_at, step: s,
      tokens: meta(s).total_tokens, cost: Number(meta(s).total_price), currency: money(meta(s).currency) })),
    ...raw.messages.filter(m => !m.workflow_run_id && kept(m)).map(m => ({
      app_id: m.app_id, run_id: m.id, created_at: m.created_at, known: [short(m.model_provider), m.model_id].filter(Boolean).join('/'),
      tokens: m.message_tokens + m.answer_tokens, cost: Number(m.total_price), currency: money(m.currency) })),
  ];
  const stepsOf = group(raw.steps.filter(s => s.workflow_run_id), s => s.workflow_run_id);
  const stepsRun = id => stepsOf.get(id)?.length ?? null;
  const runs = [
    ...raw.runs.filter(kept).map(r => ({ id: r.id, app_id: r.app_id, created_at: r.created_at, status: r.status, seconds: r.elapsed_time, tokens: r.total_tokens, test: r.triggered_from === 'debugging' })),
    ...raw.messages.filter(m => !m.workflow_run_id && kept(m)).map(m => ({ id: m.id, app_id: m.app_id, created_at: m.created_at, status: m.status === 'error' ? 'failed' : 'succeeded', seconds: m.provider_response_latency, tokens: m.message_tokens + m.answer_tokens, test: m.invoke_from === 'debugger' })),
  ];

  const totals = [...group(calls, c => c.currency)].map(([currency, list]) => [currency, sum(list, c => c.cost)]).filter(([, v]) => v > 0).sort((a, b) => byCurrency(a[0], b[0]));

  const top = [...group(calls.filter(c => c.run_id), c => `${c.run_id}|${c.currency}`)].flatMap(([, list]) => {
    const run = runs.find(r => r.id === list[0].run_id);
    return run ? [{ run, currency: list[0].currency, cost: sum(list, c => c.cost), tokens: sum(list, c => c.tokens) }] : [];
  }).filter(r => r.cost > 0);
  const dearest = [...group(top, r => r.currency)].sort((a, b) => byCurrency(a[0], b[0]))
    .flatMap(([, list]) => list.sort((a, b) => b.cost - a.cost || text(b.run.created_at, a.run.created_at)).slice(0, 10))
    .map(r => [name(r.run.app_id) + (r.run.test ? ' (test run)' : ''), round(r.cost, 4), r.currency, slice(r.run.created_at), r.tokens, stepsRun(r.run.id), round(r.run.seconds, 1), r.run.status]);

  const days = [...calls.map(c => c.created_at.slice(0, 10)), start, end].filter(Boolean).sort();
  const perDay = [];
  if (days.length) {
    const spent = group(calls, c => c.created_at.slice(0, 10));
    for (let at = Date.parse(`${days[0]}T00:00:00Z`); at <= Date.parse(`${days.at(-1)}T00:00:00Z`); at += 86400000) {
      const date = new Date(at).toISOString().slice(0, 10);
      const of = currency => round(sum((spent.get(date) ?? []).filter(c => c.currency === currency), c => c.cost), 2);
      perDay.push([date, of('USD'), of('RMB')]);
    }
  }

  const byApp = [...group(calls, c => `${c.app_id}|${c.currency}`)].map(([, list]) => ({
    app: name(list[0].app_id), currency: list[0].currency, cost: sum(list, c => c.cost),
    runs: runs.filter(r => r.app_id === list[0].app_id).length, tokens: sum(list, c => c.tokens) }))
    .sort((a, b) => byCurrency(a.currency, b.currency) || b.cost - a.cost || text(a.app, b.app))
    .map(r => [r.app, round(r.cost, 4), r.currency, r.runs, r.tokens]);

  const model = c => {
    if (c.known) return c.known;
    const data = JSON.parse(c.step.process_data || '{}');
    return [short(data.model_provider), data.model_name].filter(Boolean).join('/') || 'Unknown model';
  };
  const byModel = [...group(calls, c => `${model(c)}|${c.currency}`)].map(([, list]) => ({
    model: model(list[0]), currency: list[0].currency, cost: sum(list, c => c.cost), calls: list.length, tokens: sum(list, c => c.tokens) }))
    .sort((a, b) => byCurrency(a.currency, b.currency) || b.cost - a.cost || text(a.model, b.model))
    .map(r => [r.model, round(r.cost, 4), r.currency, r.calls, r.tokens]);

  const tries = s => (s.process_data ? JSON.parse(s.process_data).__dify_retry_history?.length ?? 0 : 0);
  const bad = steps.flatMap(s => {
    const failed = ['failed', 'exception'].includes(s.status) && !['iteration', 'loop'].includes(s.node_type) ? 1 : 0;
    return tries(s) || failed ? [{ app_id: s.app_id, title: s.title, retries: tries(s), failed }] : [];
  });
  const trouble = [...group(bad, s => `${s.app_id}|${s.title}`)].map(([, list]) => ({
    step: `${name(list[0].app_id)}: ${list[0].title}`, retries: sum(list, s => s.retries), failures: sum(list, s => s.failed) }))
    .sort((a, b) => b.retries + b.failures - a.retries - a.failures || text(a.step, b.step)).slice(0, 20)
    .map(r => [r.step, r.retries, r.failures]);

  const longest = [...runs].sort((a, b) => b.seconds - a.seconds || text(b.created_at, a.created_at)).slice(0, 10)
    .map(r => [name(r.app_id), round(r.seconds, 1), stepsRun(r.id), slice(r.created_at), r.tokens, r.status]);

  return {
    'Model cost': [[totals.length ? totals.map(([c, v]) => `${c}\u00a0${v.toFixed(2)}`).join('\u00a0+ ') : '0']],
    'Runs': [[runs.length]],
    'Failed runs (%)': [[runs.length ? round((100 * runs.filter(r => r.status === 'failed').length) / runs.length, 1) : 0]],
    'Tokens': [[sum(calls, c => c.tokens)]],
    'Most expensive runs': dearest,
    'Cost per day, USD and RMB': perDay,
    'Cost by app': byApp,
    'Cost by model': byModel,
    'Retried and failed steps': trouble,
    'Longest runs': longest,
  };
}

export const same = (got, want) => got.length === want.length && got.every((row, i) => row.length === want[i].length
  && row.every((cell, j) => (typeof want[i][j] === 'number' ? Math.abs(Number(cell) - want[i][j]) < 0.000101 || (Math.abs(Number(cell) - want[i][j]) < 0.0101 && want[i][j] !== 0) : cell === want[i][j])));

export const FILTERS = [
  ['empty', {}],
  ['last 30 days', { start: [day(29)], end: [day(0)] }],
  ['start only', { start: [day(6)] }],
  ['end only', { end: [day(30)] }],
  ['app Support triage', { app: ['Support triage'] }],
  ['app faq bot (lower case), last 30 days', { app: ['faq bot'], start: [day(29)], end: [day(0)] }],
  ['app Report writer', { app: ['Report writer'] }],
  ['app that does not exist', { app: ['Nobody'] }],
  ['relative words, last 7 days', { start: ['@day:6'], end: ['@day:0'] }],
];
