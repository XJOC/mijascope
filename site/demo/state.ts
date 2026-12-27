import type { RecentView } from '../src/api/navigation';
import type { SearchIndex } from '../src/api/search';
import type { DashboardView, Question, QuestionSummary, WorkspaceFolder, WorkspaceTree } from '../src/api/types';
import { schema } from '../demo/data';
import { language } from '../src/i18n';
import { initial } from './seed';

type State = ReturnType<typeof initial>;
const key = 'mijascope.site.v1.' + language.code;
const capacity = 1000000;

function load() {
  try {
    const data = sessionStorage.getItem(key);
    if (data && data.length <= capacity) {
      const saved = JSON.parse(data) as State;
      if (saved.users[0]?.id === 1 && saved.roles[0]?.is_admin && saved.dashboards && saved.projects[0]?.id === 1) return saved;
    }
  } catch { /* A tab with storage disabled still has its own memory. */ }
  return initial();
}

export const state = load();
export const next = () => state.next++;
export const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
export function reset() {
  try { sessionStorage.removeItem(key); } catch { /* In-memory edits vanish on reload. */ }
  location.hash = '#/dashboards/1';
  location.reload();
}

// Failure cannot leave a partially written dashboard in the running application.
export function edit(change: () => unknown) {
  const before = structuredClone(state);
  try {
    const result = change();
    const snapshot = JSON.stringify(state);
    if (snapshot.length > capacity) throw Error('invalid_input');
    try { sessionStorage.setItem(key, snapshot); } catch { /* Retain in memory only. */ }
    return result;
  } catch (error) {
    Object.assign(state, before);
    throw error;
  }
}

export const hidden = (kind: 'dashboard' | 'question', id: number) =>
  state.trash.some(t => t.kind === kind && t.id === id);
export const visibleBoards = () => state.dashboards.filter(b => !hidden('dashboard', b.id));
export const visibleQuestions = () => state.saved.filter(q => !hidden('question', q.id));
export const recent = new Map<string, RecentView>();
export function remember(view: RecentView) {
  const key = view.kind === 'dashboard' ? String(view.id) : view.table;
  recent.delete(key);
  recent.set(key, view);
  if (recent.size > 8) recent.delete(recent.keys().next().value ?? '');
}

function placements(q: Question) {
  return state.dashboards.filter(b => b.widgets.some(w => w.question?.id === q.id));
}

export function detail(q: Question): Question {
  const boards = placements(q);
  const dashboards = boards.filter(b => !hidden('dashboard', b.id)).map(({ id, title, folder_id }) => ({ id, title, folder_id }));
  return { ...q, dashboards, trashed_dashboards: boards.length - dashboards.length };
}

function updated(kind: string, id: number) { return state.updated[kind + id] ?? '2026-12-01 08:00:00'; }
export function summaries(): QuestionSummary[] {
  return visibleQuestions().map(q => ({
    id: q.id, title: q.title, folder_id: q.folder_id, chart_type: q.chart_type, project_id: q.project_id,
    updated_at: updated('question', q.id), dashboard_count: placements(q).length,
  }));
}

function summary({ id, title, widgets }: DashboardView) {
  return { id, title, favorite: state.favorites.includes(id), updated_at: updated('dashboard', id), card_count: widgets.length,
    outline: widgets.map(w => [w.width, w.height, w.chart_type] as [number, number, typeof w.chart_type]) };
}
export function tree(): WorkspaceTree {
  const children = (parent: number | null): WorkspaceFolder[] => state.folders.filter(f => f.parent_id === parent)
    .map(({ id, name }) => ({
      id, name, path_only: false, can_build: true, folders: children(id),
      question_count: visibleQuestions().filter(q => q.folder_id === id).length,
      dashboards: visibleBoards().filter(b => b.folder_id === id).map(summary),
    }));
  return { projects: children(null), databases: state.projects.filter(p => p.id === 1).map(({ id, name, kind, is_active }) =>
    ({ id, name, kind, is_active, field_scope: 'all' })) };
}

export function index(): SearchIndex {
  const boards = visibleBoards();
  return {
    folders: state.folders, dashboards: boards.map(({ id, folder_id, title }) => ({ id, folder_id, title })),
    cards: boards.flatMap(b => b.widgets.flatMap(({ id, dashboard_id, title, chart_type, question }) =>
      question || chart_type === 'heading' || chart_type === 'text' ? [] : [{ id, dashboard_id, title, chart_type }])),
    databases: tree().databases.filter(d => d.is_active).map(({ id, name }) => ({
      id, name, tables_unavailable: false, tables: schema.tables.map(({ name, approx_rows }) => ({ name, approx_rows })),
    })),
    questions: summaries(), truncated: false,
  };
}
