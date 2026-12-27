import type { Arrangement, DashboardView, NewDashboard, Question, QuestionBody, Widget } from '../src/api/types';
import { detail, next, now, recent, state, visibleBoards, visibleQuestions } from './state';

function copy(board: DashboardView, title: string, folder_id: number) {
  const target = structuredClone(board);
  target.id = next();
  target.title = title;
  target.folder_id = folder_id;
  for (const card of target.widgets) {
    card.id = next();
    card.dashboard_id = target.id;
  }
  for (const tab of target.tabs) {
    const id = next();
    for (const card of target.widgets) if (card.tab_id === tab.id) card.tab_id = id;
    tab.id = id;
  }
  state.dashboards.push(target);
  return target;
}

function moveToTrash(kind: 'dashboard' | 'question', source: DashboardView | Question) {
  const { id, folder_id, title } = source;
  if (kind === 'question' && state.dashboards.some(b => b.widgets.some(w => w.question?.id === id))) throw Error('conflict');
  state.trash.unshift({ id, folder_id, title, kind, trashed_at: now(), delete_lock: null });
  if (kind === 'dashboard') recent.delete(String(id));
  return null;
}

function trash(kind: string, id: number, restore: boolean) {
  const index = state.trash.findIndex(t => t.id === id && t.kind === kind);
  if (index < 0) throw Error('not_found');
  state.trash.splice(index, 1);
  if (!restore) {
    if (kind === 'question') state.saved = state.saved.filter(q => q.id !== id);
    else state.dashboards = state.dashboards.filter(b => b.id !== id);
  }
  return null;
}

function dashboards(id: number, method: string, action: string, input: unknown) {
  const body = input as NewDashboard;
  if (!id && method === 'POST') {
    const board: DashboardView = { ...body, id: next(), tabs: [], widgets: [], can_build: true, lock: null,
      delete_lock: null, filters_locked: false };
    state.dashboards.push(board);
    state.updated['dashboard' + board.id] = now();
    return board;
  }
  const board = visibleBoards().find(b => b.id === id);
  if (!board) throw Error('not_found');
  state.updated['dashboard' + id] = now();
  if (action === 'copy') return copy(board, body.title, body.folder_id);
  if (action === 'arrangement') {
    for (const place of (input as Arrangement).widgets) {
      const card = board.widgets.find(w => w.id === place.id);
      if (!card) throw Error('invalid_input');
      Object.assign(card, place);
    }
    return null;
  }
  if (action === 'tabs') {
    const { name, first_name } = input as { name: string; first_name?: string };
    if (!board.tabs.length && first_name) {
      const id = next();
      board.tabs.push({ name: first_name, id, position: 0 });
      board.widgets.forEach(w => w.tab_id = id);
    }
    const tab = { name, id: next(), position: board.tabs.length };
    board.tabs.push(tab);
    return tab;
  }
  if (action) throw Error('unavailable');
  if (method === 'DELETE') return moveToTrash('dashboard', board);
  if (method !== 'PUT') throw Error('invalid_input');
  return Object.assign(board, body);
}

function tabs(id: number, method: string, input: unknown, params: URLSearchParams) {
  const board = visibleBoards().find(b => b.tabs.some(t => t.id === id));
  if (!board) throw Error('not_found');
  const index = board.tabs.findIndex(t => t.id === id);
  const [tab] = board.tabs.splice(index, 1);
  if (!tab) throw Error('not_found');
  if (method === 'DELETE') {
    const move = Number(params.get('move_to'));
    if (move) board.widgets.forEach(w => { if (w.tab_id === id) w.tab_id = move; });
    else board.widgets = board.widgets.filter(w => w.tab_id !== id);
    if (board.tabs.length === 1) {
      board.tabs = [];
      board.widgets.forEach(w => w.tab_id = null);
    }
  } else {
    const { position = index, name } = input as { position?: number; name: string };
    tab.name = name;
    board.tabs.splice(position, 0, tab);
  }
  board.tabs.forEach((t, i) => t.position = i);
  return method === 'DELETE' ? null : tab;
}

function link(card: Widget, q: Question) {
  const { title, chart_type, visual_config, project_id, sql_query, rows_sql, builder } = q;
  Object.assign(card, { title, chart_type, visual_config, project_id, sql_query, rows_sql, builder,
    rows: !!rows_sql, question: { id: q.id, open: true } });
}

function questions(id: number, method: string, input: unknown) {
  const body = input as QuestionBody;
  let q = visibleQuestions().find(q => q.id === id);
  if (!id && method === 'POST') {
    q = { ...body, id: next(), can_build: true, lock: null, dashboards: [], hidden_dashboards: 0, trashed_dashboards: 0 };
    state.saved.push(q);
  } else if (q) {
    if (method === 'DELETE') return moveToTrash('question', q);
    Object.assign(q, body);
    for (const b of state.dashboards) {
      for (const card of b.widgets) if (card.question?.id === q.id) link(card, q);
    }
  }
  if (!q) throw Error('not_found');
  state.updated['question' + q.id] = now();
  return detail(q);
}

function widgets(id: number, method: string, action: string, input: unknown) {
  const body = input as Widget & { question_id?: number; folder_id: number };
  const board = visibleBoards().find(b => id ? b.widgets.some(w => w.id === id) : b.id === body.dashboard_id);
  if (!board) throw Error('not_found');
  state.updated['dashboard' + board.id] = now();
  if (method === 'DELETE') {
    board.widgets = board.widgets.filter(w => w.id !== id);
    return null;
  }
  let card = board.widgets.find(w => w.id === id);
  if (action === 'question' && card) {
    const { title, project_id, sql_query, chart_type, builder, rows_sql, visual_config } = card;
    const q = questions(0, 'POST', { title, project_id, sql_query, chart_type, builder, rows_sql, visual_config,
      filters: board.filters, folder_id: body.folder_id });
    if (!q) throw Error('invalid_input');
    link(card, q);
    return card;
  }
  if (!card) {
    card = { ...body, id: next(), col: null, row: null, project_id: body.project_id ?? null, body: body.body ?? null };
    board.widgets.push(card);
  } else Object.assign(card, body);
  if (body.question_id) {
    const q = visibleQuestions().find(q => q.id === body.question_id);
    if (!q) throw Error('not_found');
    link(card, q);
  } else card.rows = !!card.rows_sql;
  board.widgets.sort((a, b) => a.position - b.position);
  return card;
}

export function content(path: string, method: string, body: unknown, params: URLSearchParams) {
  const [, , type, raw, action = '', restore] = path.split('/');
  const id = Number(raw ?? 0);
  switch (type) {
    case 'dashboards': return dashboards(id, method, action, body);
    case 'tabs': return tabs(id, method, body, params);
    case 'questions': return questions(id, method, body);
    case 'widgets': return widgets(id, method, action, body);
    case 'trash': return trash(raw ?? '', Number(action), restore === 'restore');
  }
  return undefined;
}
