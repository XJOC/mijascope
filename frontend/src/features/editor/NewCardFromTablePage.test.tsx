import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, test } from 'vitest';

import type { Me, WorkspaceDashboard, WorkspaceFolder } from '../../api/types';
import { t } from '../../i18n';
import { adminKeys } from '../admin/adminQueries';
import { ME_QUERY_KEY } from '../auth/useMe';
import { schemaQueryKey } from '../explorer/schema';
import { WORKSPACE_TREE_KEY } from '../workspace/useWorkspaceTree';
import { NewCardFromTablePage } from './NewCardFromTablePage';

const shop = { id: 1, name: 'Shop', kind: 'mysql', is_active: true } as const;
const board: WorkspaceDashboard = { id: 3, title: 'Sales by month', card_count: 0, updated_at: '2026-12-09 10:00:00', favorite: false, outline: [] };

const folder = (id: number, name: string, builds: boolean, dashboards: WorkspaceDashboard[] = []): WorkspaceFolder => ({
  id, name, path_only: false, can_build: builds, folders: [], dashboards,
});

function render(role: Me['role'], projects: WorkspaceFolder[], refreshed = true): string {
  const client = new QueryClient();
  client.setQueryData(ME_QUERY_KEY, { id: 1, email: 'a@example.com', name: '', role } satisfies Me);
  client.setQueryData(WORKSPACE_TREE_KEY, { projects, databases: [shop] });
  if (!refreshed) {
    client.getQueryCache().find({ queryKey: WORKSPACE_TREE_KEY })?.setState({ status: 'error', error: new Error('down') });
  }
  client.setQueryData(adminKeys.projects, [{ ...shop, slug: 'shop', env_url_key: null, connection: null, db_name: 'shop', max_connections: 3, max_rows: 100, max_bytes: 100, query_timeout_ms: 100 }]);
  client.setQueryData(schemaQueryKey(1), { tables: [{ name: 'orders', columns: [], approx_rows: null, relations: [] }] });
  client.setQueryData(['projects', 1, 'labels'], { tables: [] });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/editor/new?project=1&table=orders']}>
        <NewCardFromTablePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const pick = `aria-label="${t('builder.dashboard_label')}"`;

test('a card can be saved before there is any dashboard: the header offers a new one, and no empty list', () => {
  for (const role of ['admin', 'viewer'] as const) {
    const html = render(role, [folder(1, 'Our dashboards', true)]);
    expect(html).toContain(t('browse.new_dashboard'));
    expect(html).toContain(t('builder.note_dashboard'));
    expect(html).not.toContain(pick);
  }
});

test('the list holds the dashboards of the folders they build in, with a new one beside it', () => {
  const html = render('viewer', [folder(1, 'Ours', true, [board]), folder(2, 'Theirs', false, [{ ...board, id: 4, title: 'Costs' }])]);
  expect(html).toContain(pick);
  expect(html).toContain('Sales by month');
  expect(html).not.toContain('Costs');
  expect(html).toContain(t('browse.new_dashboard'));
});

test('a list that fails to refresh leaves the question being built on the page', () => {
  for (const role of ['admin', 'viewer'] as const) {
    expect(render(role, [folder(1, 'Ours', true, [board])], false)).toContain(pick);
  }
});

test('with no project to save in, an admin is led to make the first', () => {
  const html = render('admin', []);
  expect(html).toContain(t('question.no_project'));
  expect(html).not.toContain(t('browse.new_dashboard'));
  expect(render('viewer', [])).toContain(t('build.forbidden'));
});
