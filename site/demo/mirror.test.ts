import { describe, expect, it, vi } from 'vitest';
import { request } from './api';
import { execute, render } from './sql';
import { state } from './state';
import type { BuilderDef } from '../src/api/builder';
import type { DashboardView, Me, Question } from '../src/api/types';

// The database runs in a worker of the browser. `check.mjs` tries the built one.
vi.mock('./sql', async (original) => ({
  ...await original<typeof import('./sql')>(),
  execute: vi.fn(() => Promise.resolve({ columns: [], rows: [], truncated: false })),
}));

const send = (method: string, path: string, input?: unknown) => request(path, { method, body: JSON.stringify(input) });
const get = (path: string) => send('GET', path);

describe('isolated website session', () => {
  it('uses the real editor permissions and a separate local identity', async () => {
    expect(((await (await get('/auth/me')).json()) as Me).role).toBe('admin');
    expect(state.dashboards.every(d => d.can_build)).toBe(true);
    expect(state.saved.every(q => q.can_build && q.sql_query)).toBe(true);
    expect((await get('/unknown')).status).toBe(404);
  });
  it('creates, edits, arranges, trashes and restores a dashboard', async () => {
    const body = { title: 'Lab', folder_id: 2, description: '', filters: [] };
    const board = await (await send('POST', '/admin/dashboards', body)).json() as DashboardView;
    const path = '/dashboards/' + board.id;
    const admin = '/admin' + path;
    expect((await send('PUT', admin, { ...body, title: 'Test' })).ok).toBe(true);
    const card = await (await send('POST', '/admin/widgets', { dashboard_id: board.id, question_id: 14,
      position: 0, width: 6, height: 1, tab_id: null })).json() as { id: number };
    await send('PUT', admin + '/arrangement', { tab_id: null, widgets: [{ ...card, col: 1, row: 1 }] });
    const updated = await (await get(path)).json() as DashboardView;
    expect(updated.widgets[0]?.col).toBe(1);
    expect(updated.title).toBe('Test');
    await send('DELETE', admin);
    expect((await get(path)).status).toBe(404);
    await send('POST', '/admin/trash/dashboard/' + board.id + '/restore');
    expect((await get(path)).status).toBe(200);
  });
  it('updates the placed question and preserves the independent translated seed', async () => {
    const q = await (await get('/questions/14')).json() as Question;
    await send('PUT', '/admin/questions/14', { ...q, title: 'Edited' });
    expect(state.dashboards[0]?.widgets[4]?.title).toBe('Edited');
    expect(state.saved.find(s => s.id === 14)?.title).toBe('Edited');
  });
  it('writes a question as its own database reads it', async () => {
    const day = { table: 'orders', name: 'day' };
    const builder: BuilderDef = {
      version: 1, table: 'orders', joins: [], computed: [], conditions: [], measures: [{ fn: 'count', as: 'orders' }],
      breakdowns: [{ column: day, bucket: 'month', as: 'month' }], columns: [], sort: [], limit: null,
    };
    expect((await send('POST', '/projects/1/preview-sql', { builder, values: {} })).ok).toBe(true);
    expect(vi.mocked(execute).mock.lastCall?.[0]).toContain("DATE(SUBSTR(`orders`.`day`, 1, 10), 'start of month') AS `month`");
  });
  it('quotes text filters and drops absent optional filters', () => {
    expect(render('SELECT {{name}} [[WHERE city = {{city}}]]', { name: ["O'Neil"] })).toBe("SELECT 'O''Neil' ");
  });
  it('fills a filter whatever its name is', () => {
    const sql = 'SELECT 1 [[WHERE city IN ({{ المدينة }})]] [[AND day >= {{from-day}}]]';
    expect(render(sql, { المدينة: ['مكة', 'جدة'] })).toBe("SELECT 1 WHERE city IN ('مكة','جدة') ");
  });
});
