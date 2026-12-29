import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';

import type { BuilderBreakdown, BuilderCondition, BuilderDef, BuilderSort } from '../../api/builder';
import type { DashboardFilter } from '../../api/types';
import { t } from '../../i18n';
import { BreakdownPanel } from './BreakdownPanel';
import { FilterSource } from './FilterSource';
import { SortPanel } from './OrderPanels';
import { bareDef } from './testDefs';
import { inBuilder } from './testShelf';

// The portal needs a browser, and so does a press: the switches hand their presses over by their names.
const press = new Map<string, (value: string) => void>();
vi.mock('./Panel', async (original) => ({
  ...await original<typeof import('./Panel')>(),
  Panel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('./Options', async (original) => ({
  ...await original<typeof import('./Options')>(),
  FullSegmented: ({ label, onChange }: { label: string; onChange: (value: string) => void }) => {
    press.set(label, onChange);
    return null;
  },
}));

const orders = (name: string) => ({ table: 'orders', name });
const changed = vi.fn();
const closed = vi.fn();
const actions = { anchor: null, onChange: changed, onRemove: () => undefined, onClose: closed };
const draw = (def: BuilderDef, panel: ReactNode) => renderToStaticMarkup(inBuilder(def, panel));

beforeEach(() => {
  changed.mockClear();
  closed.mockClear();
});

test('an order is turned as its other end is pressed, and its editor stays open', () => {
  const sort: BuilderSort = { by: orders('created_at'), dir: 'desc' };
  draw({ ...bareDef(), sort: [sort] }, <SortPanel {...actions} sort={sort} />);
  press.get(t('builder.sort_dir'))?.('asc');
  expect(changed).toHaveBeenCalledWith({ ...sort, dir: 'asc' });
  expect(closed).not.toHaveBeenCalled();
});

test('an order by a column that is gone stands for no other, until one is picked', () => {
  const html = draw(bareDef(), <SortPanel {...actions} sort={{ by: orders('gone'), dir: 'desc' }} />);
  expect(html).toContain('<option value="" disabled="" selected=""></option>');
});

test('a period is read as it is pressed: the name goes with it, unless somebody wrote one', () => {
  const by = (as: string): BuilderBreakdown => ({ column: orders('created_at'), bucket: 'month', as });
  const pressWeek = (breakdown: BuilderBreakdown, more: Partial<BuilderDef> = {}) => {
    draw({ ...bareDef(), breakdowns: [breakdown], ...more }, <BreakdownPanel {...actions} index={0} breakdown={breakdown} />);
    press.get(t('builder.bucket_label'))?.('week');
  };
  pressWeek(by('month'));
  expect(changed).toHaveBeenLastCalledWith({ ...by('week'), bucket: 'week' }, {});
  pressWeek(by('Paid in'), { measures: [{ fn: 'count', as: 'count' }], running: true });
  expect(changed).toHaveBeenLastCalledWith({ ...by('Paid in'), bucket: 'week' }, { running: true });
  expect(closed).not.toHaveBeenCalled();
});

test('a date condition is offered the filters of one day, and one of several days only where it reads it already', () => {
  const day = (name: string, multiple: boolean): DashboardFilter => ({ name, label: `Filter ${name}`, kind: 'date', multiple, allowed_values: [] });
  const filters = [day('days', true), day('since', false)];
  const column = orders('created_at');
  const offered = (condition: BuilderCondition) => draw(bareDef(), <FilterSource kind="date" filters={filters} condition={condition} onChange={changed} />);
  for (const fresh of [offered({ column, op: 'filter_range', from: null, to: null }), offered({ column, op: 'filter_month', filter: 'since' })]) {
    expect(fresh).toContain('Filter since');
    expect(fresh).not.toContain('Filter days');
  }
  // Left out of the place that reads it, it would look as if nothing did.
  const month = offered({ column, op: 'filter_month', filter: 'days' });
  expect(month.split('<label').filter((row) => row.includes('checked=""')).map((row) => row.includes('Filter days'))).toEqual([true]);
  const [from, to] = offered({ column, op: 'filter_range', from: 'days', to: null }).split('</select>');
  expect(from).toContain('<option value="days" selected="">Filter days</option>');
  expect(to).not.toContain('Filter days');
  // Turned to a month, the condition reads the first it could have been offered.
  press.get(t('builder.filter_date_mode'))?.('month');
  expect(changed).toHaveBeenLastCalledWith({ column, op: 'filter_month', filter: 'since' });
  // Pressed where it stands already, it keeps the one it reads.
  offered({ column, op: 'filter_month', filter: 'days' });
  press.get(t('builder.filter_date_mode'))?.('month');
  expect(changed).toHaveBeenLastCalledWith({ column, op: 'filter_month', filter: 'days' });
});
