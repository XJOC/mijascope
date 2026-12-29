import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, test } from 'vitest';

import type { Me, Question, WorkspaceDashboard, WorkspaceFolder } from '../../api/types';
import { t } from '../../i18n';
import { ME_QUERY_KEY } from '../auth/useMe';
import { WORKSPACE_TREE_KEY } from '../workspace/useWorkspaceTree';
import { AddToDashboardDialog } from './AddToDashboardDialog';

const question: Question = {
  id: 9, folder_id: 2, title: 'Orders', chart_type: 'bar', project_id: 1, sql_query: 'SELECT 1',
  visual_config: { x: null, y: [], money: [] }, filters: [], can_build: true, lock: null,
  dashboards: [], hidden_dashboards: 0, trashed_dashboards: 0,
};
const board: WorkspaceDashboard = { id: 3, title: 'Sales by month', card_count: 0, updated_at: '2026-12-09 10:00:00', favorite: false, outline: [] };

const folder = (id: number, name: string, builds: boolean, dashboards: WorkspaceDashboard[] = []): WorkspaceFolder => ({
  id, name, path_only: false, can_build: builds, folders: [], dashboards,
});

function render(role: Me['role'], projects: WorkspaceFolder[]): string {
  const client = new QueryClient();
  client.setQueryData(ME_QUERY_KEY, { id: 1, email: 'a@example.com', name: '', role } satisfies Me);
  client.setQueryData(WORKSPACE_TREE_KEY, { projects, databases: [] });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AddToDashboardDialog question={question} onClose={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const rows = (html: string) => [...html.matchAll(/type="radio"[^>]*value="(\d+)"(.*?)<\/label>/g)].map(([, id, row]) => `${String(id)} ${String(row).replace(/<[^>]*>/g, '|')}`);

test('with no dashboard yet, the dialog asks for the name of a new one and says which folder it goes in', () => {
  const html = render('admin', [folder(1, 'Shop', true), folder(2, 'Sales', true)]);
  expect(html).toContain(t('question.new_board_name'));
  expect(html).toContain(`${t('create.folder')}: Sales`);
  expect(html).not.toContain('role="radiogroup"');
  expect(html).toMatch(/<button type="submit"[^>]* disabled=""/);
});

test('a new dashboard leads the list, in the folder of the question when they build there, and nothing is picked for them', () => {
  const own = rows(render('admin', [folder(1, 'Shop', true, [board]), folder(2, 'Sales', true)]));
  expect(own).toHaveLength(2);
  expect(own[0]).toContain(t('browse.new_dashboard'));
  expect(own[0]).toContain('Sales');
  expect(own[1]).toContain('Sales by month');
  const elsewhere = rows(render('viewer', [folder(1, 'Shop', true, [board]), folder(2, 'Sales', false)]));
  expect(elsewhere[0]).toContain('Shop');
  const html = render('viewer', [folder(1, 'Shop', true, [board])]);
  expect(html).not.toContain('checked=""');
  expect(html).not.toContain(t('question.new_board_name'));
});
