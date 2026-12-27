import { expect, it } from 'vitest';
import landing from '../../site/site.js?raw';
import type { QueryResult, WorkspaceTree } from '../src/api/types';
import type { SearchIndex } from '../src/api/search';
import { demoRequest } from './api';
import { sales } from './store';

const request = (path: string, filters?: Record<string, string[]>) => demoRequest('/api/v1' + path,
  filters ? { method: 'POST', body: JSON.stringify({ filters }) } : {});
const rows = async (table: string, params = '') => request('/projects/1/tables/' + table + '/rows?' + params).json() as Promise<QueryResult>;

it('exposes the same database and saved questions in navigation and search', async () => {
  const tree = await request('/workspace/tree').json() as WorkspaceTree;
  const index = await request('/search/index').json() as SearchIndex;
  expect(tree.databases).toHaveLength(1);
  expect(index.databases[0]?.id).toBe(tree.databases[0]?.id);
  expect(index.databases[0]?.tables).toHaveLength(5);
  expect(index.questions).toHaveLength(4);
  for (const q of index.questions) {
    const filter = { channel: ['الموقع'] };
    const card = await request('/widgets/' + String(q.id) + '/run', filter).json();
    expect(card).toHaveProperty('columns');
    expect(await request('/questions/' + String(q.id) + '/run', filter).json()).toEqual(card);
    expect(await request('/questions/' + String(q.id) + '/export.json', filter).json()).toEqual(card);
  }
  expect(request('/projects/1/tables/missing/rows').status).toBe(404);
  expect(request('/admin/questions', {}).status).toBe(404);
});

it('reconciles every order to a day, city and channel, including the last page', async () => {
  const sums = new Map<string, number>();
  const ids = new Set<number>();
  for (let page = 1; page <= 31; page++) {
    const response = request('/projects/1/tables/orders/rows?per_page=200&page=' + String(page));
    expect(response.headers.get('X-Has-Next')).toBe(String(page < 31));
    const data = await response.json() as QueryResult;
    for (const [id, day, city, channel, value] of data.rows) {
      ids.add(Number(id));
      const key = JSON.stringify([day, city, channel]);
      sums.set(key, (sums.get(key) ?? 0) + Number(value));
    }
  }
  expect(ids.size).toBe(6132);
  expect(sums.size).toBe(450);
  for (const { day, city, channel, value } of sales) expect(sums.get(JSON.stringify([day, city, channel]))).toBe(value);
});

it('sorts numerically without changing source order and exports every filtered row', async () => {
  const query = 'search_col=city&search=رياض&filter_col=channel&filter_val=التطبيق&sort_by=amount&sort_dir=desc&per_page=2';
  const top = await rows('daily_sales', query);
  expect(top.rows.map(r => r.at(-1))).toEqual([11650, 10635]);
  expect((await rows('daily_sales')).rows[0]?.at(-1)).toBe(7355);
  const csv = request('/projects/1/tables/daily_sales/export.csv?' + query);
  expect(csv.headers.get('X-Row-Count')).toBe('30');
  expect((await csv.text()).split('\r\n')).toHaveLength(31);
  expect((await rows('cities', 'filter_col=city&filter_val=الرياض')).rows).toEqual([['الرياض', 567072]]);
  expect((await rows('orders', 'search_col=id&search=missing')).rows).toEqual([]);
});

it('keeps every lens amount aligned with its sales detail and city table', async () => {
  const table = await rows('cities');
  const cities = [...landing.matchAll(/\[t\("([^"]+)", "([^"]+)"\), (\d+)\]/g)];
  expect(cities).toHaveLength(table.rows.length);
  for (const [, , name, amount] of cities) {
    const by = { column: 'المدينة', value: name };
    const request = { method: 'POST', body: JSON.stringify({ filters: {}, by }) };
    const details = await demoRequest('/api/v1/widgets/15/rows', request).json() as QueryResult;
    expect(details.rows).toHaveLength(90);
    expect(details.rows.reduce((total, row) => total + Number(row.at(-1)), 0)).toBe(Number(amount));
    expect(table.rows).toContainEqual([name, Number(amount)]);
  }
});
