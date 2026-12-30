// Each card's figure worked out a second way: all rows of the daily tables are
// read as they are and added up here, without the cards' SQL.
import { day, rows, today } from './lib.mjs';

export const load = () => ({
  user: rows('SELECT * FROM "LiteLLM_DailyUserSpend"'),
  team: rows('SELECT * FROM "LiteLLM_DailyTeamSpend"'),
  teams: rows('SELECT team_id, team_alias, spend, max_budget, budget_duration FROM "LiteLLM_TeamTable"'),
  goneTeams: rows('SELECT team_id, team_alias FROM "LiteLLM_DeletedTeamTable"'),
  keys: rows('SELECT * FROM "LiteLLM_VerificationToken"'),
  goneKeys: rows('SELECT * FROM "LiteLLM_DeletedVerificationToken"'),
  templates: rows('SELECT budget_id, max_budget FROM "LiteLLM_BudgetTable"'),
});

const sum = (list, f) => list.reduce((total, r) => total + Number(typeof f === 'string' ? r[f] : f(r)), 0);
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const group = (list, key) => list.reduce((map, r) => map.set(key(r), [...(map.get(key(r)) ?? []), r]), new Map());
const byValueThenName = (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]));
const model = r => r.model_group || r.model || 'Unknown model';
const back = text => (text?.startsWith('@day:') ? day(Number(text.slice(5))) : text);

export function expected(raw, filters) {
  const [start, end, team] = [back(filters.start?.[0]), back(filters.end?.[0]), filters.team?.[0]?.toLowerCase()];
  const ids = new Set([...raw.teams, ...raw.goneTeams].filter(t => t.team_alias?.toLowerCase() === team).map(t => t.team_id));
  const inRange = r => (!start || r.date >= start) && (!end || r.date <= end);
  const src = (team ? raw.team.filter(r => ids.has(r.team_id)) : raw.user).filter(inRange);
  // Requests without a team sit in the team table too, under an empty team_id.
  const teamRows = raw.team.filter(r => r.team_id && inRange(r) && (!team || ids.has(r.team_id)));
  const nameOf = id => {
    const live = raw.teams.find(t => t.team_id === id);
    const gone = raw.goneTeams.find(t => t.team_id === id);
    const plain = t => t.team_alias || `Unnamed team ${id.slice(0, 8)}`;
    return live ? plain(live) : gone ? `${plain(gone)} (deleted)` : `Unknown team ${id.slice(0, 8)}`;
  };
  const requests = sum(src, 'api_requests');

  const days = [...src.map(r => r.date), start, end].filter(Boolean).sort();
  const perDay = [];
  if (days.length) {
    const spent = group(src, r => r.date);
    for (let at = Date.parse(`${days[0]}T00:00:00Z`); at <= Date.parse(`${days.at(-1)}T00:00:00Z`); at += 86400000) {
      const date = new Date(at).toISOString().slice(0, 10);
      perDay.push([date, r2(sum(spent.get(date) ?? [], 'spend'))]);
    }
  }
  const teamSpend = new Map([...group(teamRows, r => r.team_id)].map(([id, list]) => [nameOf(id), sum(list, 'spend')]));
  teamSpend.set('No team', sum(src, 'spend') - sum(teamRows, 'spend'));
  const ranked = entries => entries.filter(([, v]) => r2(v) > 0).sort(byValueThenName).slice(0, 10).map(([k, v]) => [k, r2(v)]);

  const budgets = raw.teams.filter(t => !team || t.team_alias?.toLowerCase() === team)
    .sort((a, b) => {
      const used = t => (t.max_budget ? t.spend / t.max_budget : -Infinity);
      return (used(b) - used(a) || 0) || b.spend - a.spend;
    })
    .map(t => [t.team_alias || `Unnamed team ${t.team_id.slice(0, 8)}`,
      t.max_budget === null ? 'No budget' : t.max_budget === 0 ? 'Zero budget' : `${(100 * t.spend / t.max_budget).toFixed(1)}%`,
      r2(t.spend), t.max_budget === null ? 'No budget' : t.max_budget.toFixed(2),
      t.max_budget === null ? '-' : t.budget_duration ?? 'Never']);

  const keys = [...group(src, r => r.api_key)].map(([hash, list]) => [hash, sum(list, 'spend'), list]).sort(byValueThenName).slice(0, 10)
    .map(([hash, spend, list]) => {
      const live = raw.keys.find(k => k.token === hash);
      const gone = raw.goneKeys.find(k => k.token === hash);
      const key = live ?? gone;
      const owner = live?.team_id ?? gone?.team_id;
      return [(hash === 'litellm_proxy_master_key' ? 'Master key' : key?.key_alias || key?.key_name || 'Unknown key') + (gone && !live ? ' (deleted)' : ''),
        r2(spend), owner ? nameOf(owner) : 'No team', sum(list, 'api_requests'), sum(list, 'failed_requests')];
    });

  const at = text => (text ? Date.parse(`${text.slice(0, 19)}Z`) : null);
  const signIn = k => k.team_id === 'litellm-dashboard' && !k.key_alias && k.expires && k.created_at
    && at(k.expires) - at(k.created_at) <= 25 * 3600000 && k.max_budget !== null && k.max_budget <= 1;
  const money = v => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const newest = [...raw.keys, ...raw.goneKeys.filter(g => !raw.keys.some(k => k.token === g.token)).map(g => ({ ...g, gone: true }))]
    .filter(k => !signIn(k) && (!team || ids.has(k.team_id)))
    .sort((a, b) => (at(b.created_at) ?? -Infinity) - (at(a.created_at) ?? -Infinity) || (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.token < b.token ? -1 : 1))
    .slice(0, 20)
    .map(k => {
      const budget = k.max_budget ?? raw.templates.find(t => t.budget_id === k.budget_id)?.max_budget ?? null;
      return [k.created_at ? k.created_at.slice(0, 16).replace('T', ' ') : 'Unknown',
        (k.key_alias || k.key_name || 'Unknown key') + (k.gone ? ' (deleted)' : ''),
        !k.team_id ? 'No team' : k.team_id === 'litellm-dashboard' ? 'Admin UI' : nameOf(k.team_id),
        budget === null ? 'No budget' : money(budget), r2(k.spend)];
    });

  const models = [...group(src, model)];
  return {
    'Spend (USD)': [[r2(sum(src, 'spend'))]],
    'Requests': [[requests]],
    'Failed requests (%)': [[requests ? Math.round(1000 * sum(src, 'failed_requests') / requests) / 10 : 0]],
    'Tokens': [[sum(src, 'prompt_tokens') + sum(src, 'completion_tokens')]],
    'Spend per day (USD)': perDay,
    'Top 10 teams by spend (USD)': ranked([...teamSpend]),
    'Top 10 models by spend (USD)': ranked(models.map(([name, list]) => [name, sum(list, 'spend')])),
    'Team budgets and current spend (USD)': budgets,
    'Top 10 keys by spend (USD)': keys,
    'Newest keys': newest,
    'Failed requests by model, top 10': models.map(([name, list]) => [name, sum(list, 'failed_requests')]).filter(([, v]) => v > 0).sort(byValueThenName).slice(0, 10),
    'Slowest models: average seconds per successful request': models.filter(([, list]) => sum(list, 'timed_requests') > 0)
      .map(([name, list]) => [name, sum(list, 'total_response_time_ms') / sum(list, 'timed_requests') / 1000])
      .sort(byValueThenName).slice(0, 10).map(([name, v]) => [name, r2(v), sum(models.find(m => m[0] === name)[1], 'timed_requests')]),
  };
}

export const same = (got, want) => got.length === want.length && got.every((row, i) => row.length === want[i].length
  && row.every((cell, j) => (typeof want[i][j] === 'number' ? Math.abs(Number(cell) - want[i][j]) < 0.0101 : cell === want[i][j])));

export const FILTERS = [
  ['empty', {}],
  ['last 30 days (default)', { start: [day(29)], end: [today] }],
  ['start only', { start: [day(6)] }],
  ['end only', { end: [day(30)] }],
  ['team Search', { team: ['Search'] }],
  ['team support (lower case), last 30 days', { team: ['support'], start: [day(29)], end: [today] }],
  ['team Pilot (deleted)', { team: ['Pilot'] }],
  ['team that does not exist', { team: ['Nobody'] }],
  ['relative words, last 7 days', { start: ['@day:6'], end: ['@day:0'] }],
];
