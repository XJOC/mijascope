import { matchPath } from 'react-router';

/**
 * What a page looks like from afar. Reading: a board, home's tiles, a folder's tiles, cells, or an answer under its
 * tools. Editing: a board's plan, a desk, and a new question's start and steps. Settings: a list, a list beside its
 * details, a form beside what it makes, the public links' table, and the two pages laid out edge to edge.
 */
export type PageShape =
  | 'board' | 'home' | 'tiles' | 'databases' | 'tables' | 'answer'
  | 'plan' | 'desk' | 'start' | 'steps'
  | 'list' | 'split' | 'form' | 'links' | 'identity' | 'log';

export interface PageLook {
  shape: PageShape;
  /** A way back stands over the headline. */
  crumb?: boolean;
}

const LOOKS: readonly (readonly [pattern: string, look: PageLook])[] = [
  ['/', { shape: 'home' }],
  ['/folders/:id', { shape: 'tiles', crumb: true }],
  ['/data', { shape: 'databases' }],
  ['/data/:id', { shape: 'tables', crumb: true }],
  ['/catalog', { shape: 'tiles', crumb: true }],
  ['/dashboards/:id', { shape: 'board' }],
  ['/dashboards/:id/arrange', { shape: 'board' }],
  ['/dashboards/:id/edit', { shape: 'plan' }],
  ['/dashboards/:id/rows', { shape: 'answer', crumb: true }],
  ['/questions/:id', { shape: 'answer', crumb: true }],
  ['/data/:id/:table', { shape: 'answer', crumb: true }],
  ['/cards/:id/edit', { shape: 'desk' }],
  ['/questions/:id/edit', { shape: 'desk' }],
  ['/editor/new', { shape: 'steps' }],
  ['/settings/identity', { shape: 'identity' }],
  ['/settings/query-log', { shape: 'log' }],
  ['/settings/public-links', { shape: 'links' }],
  ['/settings/people/roles/new', { shape: 'split', crumb: true }],
  ['/settings/people/roles/:id', { shape: 'split', crumb: true }],
  ['/settings/reports/new', { shape: 'form', crumb: true }],
  ['/settings/reports/:id/edit', { shape: 'form', crumb: true }],
  ['/settings/reports', { shape: 'split' }],
  ['/settings/reports/:id', { shape: 'split' }],
  ['/settings/alerts/new', { shape: 'form', crumb: true }],
  ['/settings/alerts/:id/edit', { shape: 'form', crumb: true }],
  ['/settings/alerts', { shape: 'split' }],
  ['/settings/alerts/:id', { shape: 'split' }],
];

/** Where a question or a card is new, its address says how it will be asked. */
function newQuestion(pathname: string, search: string): PageLook | undefined {
  if (pathname !== '/questions/new' && matchPath('/dashboards/:id/cards/new', pathname) === null) return undefined;
  const params = new URLSearchParams(search);
  if (params.has('sql') || params.has('kind')) return { shape: 'desk' };
  return { shape: params.has('table') ? 'steps' : 'start' };
}

export function pageLook(pathname: string, search: string): PageLook {
  return newQuestion(pathname, search) ?? LOOKS.find(([pattern]) => matchPath(pattern, pathname) !== null)?.[1] ?? { shape: 'list' };
}
