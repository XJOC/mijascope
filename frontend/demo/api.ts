import type { Identity } from '../src/api/identity';
import type { RecentView, Settings } from '../src/api/navigation';
import type { SearchIndex } from '../src/api/search';
import type { Me, QueryResult, RowsRequest, WorkspaceDashboard, WorkspaceFolder, WorkspaceTree } from '../src/api/types';
import { t } from '../src/i18n';
import { database, labels, schema, tableRows } from './data';
import { questions } from './questions';
import { ar, boards, readCard } from './store';

export const settings: Settings = { board_layout: 'spaced' };
const reader: Me = {
  id: 1, role: 'viewer', has_password: false, access_revision: 'demo',
  email: 'sara@example.invalid', name: ar ? 'سارة' : 'Sara', role_name: ar ? 'قارئ' : 'Viewer',
};
export const identity: Identity = {
  product_name: t('identity.default_name'), primary_color: null, second_color: null,
  chart_mode: 'follow', currency: ar ? 'SAR' : 'USD', tokens: null, logos: { light: null, dark: null },
};

const folders = [
  { id: 1, parent_id: null, name: ar ? 'متجر تجريبي' : 'Demo store' },
  { id: 2, parent_id: 1, name: ar ? 'المبيعات' : 'Sales' },
  { id: 3, parent_id: 1, name: ar ? 'العمليات' : 'Operations' },
];
const favorites = new Set([1]);
const recent = new Map<string, RecentView>();

function remember(view: RecentView) {
  const key = view.kind === 'dashboard' ? String(view.id) : view.table;
  recent.delete(key);
  recent.set(key, view);
  if (recent.size > 8) recent.delete(recent.keys().next().value ?? '');
}

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

function tree(): WorkspaceTree {
  const dashboards = boards.map(({ id, title, widgets }): WorkspaceDashboard => ({
    id, title, favorite: favorites.has(id), updated_at: '2026-12-01 08:00:00', card_count: widgets.length,
    outline: widgets.map(card => [card.width, card.height, card.chart_type]),
  }));
  function children(parent: number | null): WorkspaceFolder[] {
    return folders.filter(f => f.parent_id === parent).map(({ id, name }) => ({
      id, name, path_only: false, can_build: false,
      question_count: questions.filter(q => q.summary.folder_id === id).length, folders: children(id),
      dashboards: dashboards.filter((_, i) => boards[i]?.folder_id === id),
    }));
  }
  return { projects: children(null), databases: [database] };
}

function index(): SearchIndex {
  return {
    folders, dashboards: boards.map(({ id, folder_id, title }) => ({ id, folder_id, title })),
    cards: boards.flatMap(b => b.widgets.flatMap(({ id, dashboard_id, title, chart_type, question }) =>
      question || chart_type === 'heading' || chart_type === 'text' ? [] : [{ id, dashboard_id, title, chart_type }])),
    databases: [{
      id: database.id, name: database.name, tables_unavailable: false,
      tables: schema.tables.map(({ name, approx_rows }) => ({ name, approx_rows })),
    }],
    questions: questions.map(({ summary: { id, title, chart_type, folder_id } }) => ({ id, title, chart_type, folder_id })),
    truncated: false,
  };
}

function read(path: string, params: URLSearchParams) {
  switch (path) {
    case '/projects/1/schema': return schema;
    case '/projects/1/labels': return labels;
    case '/questions': return questions.map(q => q.summary)
      .filter(q => !params.has('folder_id') || q.folder_id === Number(params.get('folder_id')));
    case '/identity': return identity;
    case '/auth/me': return reader;
    case '/workspace/tree': return tree();
    case '/settings': return settings;
    case '/me/recent': return Array.from(recent.values()).reverse();
    case '/search/index': return index();
    case '/admin/assistant/link': return null;
  }
  if (path.startsWith('/questions/')) return questions.find(q => path === '/questions/' + String(q.detail.id))?.detail;
  const board = boards.find(b => path === '/dashboards/' + String(b.id));
  if (board && !params.has('peek')) {
    const { id, title, folder_id } = board;
    remember({ kind: 'dashboard', id, title, folder_id, viewed_at: now() });
  }
  return board;
}

function csv({ columns, rows }: QueryResult) {
  const text = [columns, ...rows].map(row =>
    row.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n');
  return new Response('\uFEFF' + text, { headers: {
    'Content-Type': 'text/csv;charset=utf-8', 'X-Row-Count': String(rows.length), 'X-Truncated': 'false',
  } });
}

function missing() {
  return Response.json({ code: 'not_found' }, { status: 404 });
}

function get(path: string, params: URLSearchParams) {
  const table = /^\/projects\/1\/tables\/(\w+)\/(rows|export\.csv)$/.exec(path);
  if (table?.[1]) {
    const name = table[1];
    const file = table[2] === 'export.csv';
    const page = tableRows(name, params, file);
    if (!page) return missing();
    if (file) return csv(page.result);
    remember({ kind: 'table', project_id: database.id, table: name, viewed_at: now() });
    return Response.json(page.result, { headers: { 'X-Has-Next': String(page.hasNext) } });
  }
  const data = read(path, params);
  return data === undefined ? missing() : Response.json(data);
}

function run(path: string, request: RowsRequest) {
  const match = /^\/(widgets|questions)\/(\d+)\/(run|rows|rows\.csv|export\.csv|export\.json)$/.exec(path);
  if (!match) return missing();
  const [, kind, id, action] = match;
  const widget = kind === 'widgets'
    ? boards.flatMap(b => b.widgets).find(w => w.id === Number(id))
    : questions.find(q => q.detail.id === Number(id))?.card;
  if (!widget) return missing();
  const rows = action === 'rows' || action === 'rows.csv';
  const { filters, by, split } = request;
  if (rows) {
    if (kind !== 'widgets' || !widget.rows || by?.column !== widget.visual_config.x) return missing();
    if (split && (split.column !== widget.visual_config.col_col || !split.value)) return missing();
    if (split && filters.channel?.[0] && filters.channel[0] !== split.value) return missing();
  }
  const result = readCard(widget, filters, rows ? request : undefined);
  if (action === 'export.csv' || action === 'rows.csv') return csv(result);
  if (action === 'export.json') {
    if (kind !== 'questions') return missing();
    return Response.json(result, { headers: { 'X-Row-Count': String(result.rows.length), 'X-Truncated': 'false' } });
  }
  return Response.json(result);
}

// Bound only to the demo build's API client. No fallback to a network or a real account.
export function demoRequest(input: string, init: RequestInit): Response {
  init.signal?.throwIfAborted();
  const [path, query] = input.slice('/api/v1'.length).split('?');
  const method = init.method ?? 'GET';
  if (!input.startsWith('/api/v1/') || !path) return missing();
  if (method === 'GET') return get(path, new URLSearchParams(query));
  if ((path === '/auth/logout' && method === 'POST') || (path === '/admin/assistant/link' && method === 'DELETE')) {
    return new Response(null, { status: 204 });
  }
  const star = boards.find(b => path === '/me/favorites/' + String(b.id));
  if (star && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') favorites.add(star.id);
    else favorites.delete(star.id);
    return new Response(null, { status: 204 });
  }
  if (method !== 'POST' || typeof init.body !== 'string') return missing();
  return run(path, JSON.parse(init.body) as RowsRequest);
}
