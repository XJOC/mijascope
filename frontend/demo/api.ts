import type { Identity } from '../src/api/identity';
import type { RecentView, Settings } from '../src/api/navigation';
import type { SearchIndex } from '../src/api/search';
import type { Me, QueryResult, RowsRequest, WorkspaceDashboard, WorkspaceFolder, WorkspaceTree } from '../src/api/types';
import { t } from '../src/i18n';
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
const recent = new Map<number, RecentView>();

function tree(): WorkspaceTree {
  const dashboards = boards.map(({ id, title, widgets }): WorkspaceDashboard => ({
    id, title, favorite: favorites.has(id), updated_at: '2026-12-01 08:00:00', card_count: widgets.length,
    outline: widgets.map(card => [card.width, card.height, card.chart_type]),
  }));
  function children(parent: number | null): WorkspaceFolder[] {
    return folders.filter(f => f.parent_id === parent).map(({ id, name }) => ({
      id, name, path_only: false, can_build: false, question_count: 0, folders: children(id),
      dashboards: id === 2 ? dashboards : [],
    }));
  }
  return { projects: children(null), databases: [] };
}

function index(): SearchIndex {
  return {
    folders, dashboards: boards.map(({ id, folder_id, title }) => ({ id, folder_id, title })),
    cards: boards.flatMap(b => b.widgets.flatMap(({ id, dashboard_id, title, chart_type }) =>
      chart_type === 'heading' || chart_type === 'text' ? [] : [{ id, dashboard_id, title, chart_type }])),
    databases: [], questions: [], truncated: false,
  };
}

function read(path: string, peek: boolean) {
  switch (path) {
    case '/identity': return identity;
    case '/auth/me': return reader;
    case '/workspace/tree': return tree();
    case '/settings': return settings;
    case '/me/recent': return Array.from(recent.values()).reverse();
    case '/search/index': return index();
    case '/admin/assistant/link': return null;
  }
  const board = boards.find(b => path === '/dashboards/' + String(b.id));
  if (board && !peek) {
    const { id, title, folder_id } = board;
    recent.delete(id);
    recent.set(id, { kind: 'dashboard', id, title, folder_id, viewed_at: new Date().toISOString().slice(0, 19).replace('T', ' ') });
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

// Bound only to the demo build's API client. No fallback to a network or a real account.
export function demoRequest(input: string, init: RequestInit): Response {
  init.signal?.throwIfAborted();
  const [path, query] = input.slice('/api/v1'.length).split('?');
  const method = init.method ?? 'GET';
  const missing = () => Response.json({ code: 'not_found' }, { status: 404 });
  if (!input.startsWith('/api/v1/') || !path) return missing();
  if (method === 'GET') {
    const data = read(path, new URLSearchParams(query).has('peek'));
    return data === undefined ? missing() : Response.json(data);
  }
  if ((path === '/auth/logout' && method === 'POST') || (path === '/admin/assistant/link' && method === 'DELETE')) {
    return new Response(null, { status: 204 });
  }
  const star = boards.find(b => path === '/me/favorites/' + String(b.id));
  if (star && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') favorites.add(star.id);
    else favorites.delete(star.id);
    return new Response(null, { status: 204 });
  }
  const match = /^\/widgets\/(\d+)\/(run|rows|rows\.csv)$/.exec(path);
  if (!match || method !== 'POST' || typeof init.body !== 'string') return missing();
  const widget = boards.flatMap(b => b.widgets).find(w => w.id === Number(match[1]));
  if (!widget || (match[2] !== 'run' && !widget.rows)) return missing();
  const request = JSON.parse(init.body) as RowsRequest;
  const { filters, by, split } = request;
  if (match[2] !== 'run') {
    if (by?.column !== widget.visual_config.x) return missing();
    if (split && (split.column !== widget.visual_config.col_col || !split.value)) return missing();
    if (split && filters.channel?.[0] && filters.channel[0] !== split.value) return missing();
  }
  const data = readCard(widget, filters, match[2] === 'run' ? undefined : request);
  return match[2] === 'rows.csv' ? csv(data) : Response.json(data);
}
