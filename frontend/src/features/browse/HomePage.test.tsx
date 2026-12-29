import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, test } from 'vitest';

import type { Me, WorkspaceTree } from '../../api/types';
import { t } from '../../i18n';
import { ME_QUERY_KEY } from '../auth/useMe';
import { WORKSPACE_TREE_KEY } from '../workspace/useWorkspaceTree';
import { HomePage } from './HomePage';
import { RECENT_KEY } from './useFavorite';

const project = { id: 1, name: 'Our dashboards', path_only: false, can_build: true, folders: [], dashboards: [] };
const database = { id: 1, name: 'Shop', kind: 'mysql', is_active: true } as const;

function render(role: Me['role'], tree: WorkspaceTree): string {
  const client = new QueryClient();
  client.setQueryData(ME_QUERY_KEY, { id: 1, email: 'a@example.com', name: '', role } satisfies Me);
  client.setQueryData(WORKSPACE_TREE_KEY, tree);
  client.setQueryData(RECENT_KEY, []);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

test('before the first database, an admin has one step on the page: adding it', () => {
  for (const projects of [[project], []]) {
    const html = render('admin', { projects, databases: [] });
    expect(html).toContain(t('projects.empty'));
    expect(html.match(/<(a|button)\b[^>]*>/g)?.filter((tag) => !tag.includes('aria-label='))).toEqual([expect.stringContaining('href="/settings/databases/new"')]);
    expect(html).not.toContain(t('home.recent'));
    expect(html).not.toContain(t('browse.new_project'));
  }
});

test('with a database, an admin has what was opened lately and a new project', () => {
  const html = render('admin', { projects: [project], databases: [database] });
  expect(html).toContain(t('home.recent'));
  expect(html).toContain(t('browse.new_project'));
  expect(html).not.toContain('/settings/databases/new');
});

test('anyone else is not asked for a database, which is not theirs to add', () => {
  const html = render('viewer', { projects: [project], databases: [] });
  expect(html).toContain(t('home.recent'));
  expect(html).not.toContain(t('projects.empty'));
});
