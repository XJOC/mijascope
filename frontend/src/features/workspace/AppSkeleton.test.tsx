import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, test } from 'vitest';

import { ME_QUERY_KEY } from '../auth/useMe';
import { SETTINGS_KEY } from '../dashboards/useBoardLayout';
import { AppSkeleton } from './AppSkeleton';

function draw(path: string, client = new QueryClient()) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><AppSkeleton /></MemoryRouter></QueryClientProvider>,
  );
}

const PATHS = [
  '/', '/folders/4', '/data', '/data/2', '/data/2/orders', '/dashboards/3', '/dashboards/3/edit', '/questions/7', '/questions/7/edit',
  '/questions/new', '/editor/new', '/settings/identity', '/settings/query-log', '/settings/public-links', '/dashboards/3/arrange', '/settings/reports', '/settings/reports/new', '/trash',
];

test.each(PATHS)('%s says once, in its main part, that it is loading', (path) => {
  const main = draw(path).split('<main')[1] ?? '';
  expect(main.match(/role="status"/g)).toHaveLength(1);
});

test('the editors stand without the sidebar, as they open', () => {
  expect(draw('/').match(/role="status"/g)).toHaveLength(2);
  expect(draw('/questions/7/edit').match(/role="status"/g)).toHaveLength(1);
});

test('it follows the stored card shape once the settings are known', () => {
  const client = new QueryClient();
  client.setQueryData(ME_QUERY_KEY, { id: 1 });
  client.setQueryData(SETTINGS_KEY, { board_layout: 'spaced' });
  expect(draw('/questions/7', client)).toContain('rounded-sheet');
  expect(draw('/questions/7')).not.toContain('rounded-sheet');
});
