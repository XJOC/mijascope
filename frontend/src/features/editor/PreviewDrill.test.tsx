import { useContext, type ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

import type { BuilderDef } from '../../api/builder';
import type { DashboardFilter, QueryResult } from '../../api/types';
import { t } from '../../i18n';
import { buildLabelIndex } from '../builder/labels';
import { bareDef } from '../builder/testDefs';
import { schemaQuery, shopLabels } from '../builder/testShelf';
import { shopSchema } from '../builder/testSchema';
import { CardContext, DrillContext } from '../dashboards/drillContext';
import { mount } from '../dashboards/linkedFixtures';
import { PreviewDrill } from './PreviewDrill';
import type { CardDraft } from './useCardDraft';

const run = vi.fn();
let behind: QueryResult | null = null;
vi.mock('./usePreview', () => ({ usePreview: () => ({ run, reset: () => undefined, result: behind, error: null }) }));

beforeEach(() => {
  run.mockClear();
  behind = null;
});

const orders = (name: string) => ({ table: 'orders', name });
const monthly: BuilderDef = {
  ...bareDef(), conditions: [{ column: orders('status'), op: 'filter', filter: 'status' }],
  measures: [{ fn: 'count', as: 'n' }, { fn: 'avg', column: orders('total'), as: 'mean' }],
  breakdowns: [{ column: orders('created_at'), bucket: 'month', as: 'month' }],
};
const drawn: QueryResult = { columns: ['month', 'n', 'mean'], rows: [['2024-01-01', 1, 10], ['2024-02-01', 2, 30]], truncated: false };
const status: DashboardFilter = { name: 'status', label: 'Status', kind: 'text', multiple: true, allowed_values: [] };

/** Stands for the drawing: one mark, which says whether it opens anything. */
function Mark({ children }: { children: ReactNode }) {
  const { pick } = useContext(DrillContext);
  const { rows } = useContext(CardContext);
  const target = { column: 'month', value: '2024-02-01', filter: null, rows: true };
  const press = () => pick({ target, source: '', cardId: 0, point: { x: 0, y: 0, touch: false }, figure: null, returnTo: null });
  return <>{rows ? <button onClick={press}>Open</button> : 'shut'}{children}</>;
}

/** The answer asked for paid orders, under a filter that has been turned to late ones since. */
async function preview(builder: BuilderDef, y: string[]) {
  const form = { project_id: 1, title: 'Monthly', chart_type: 'line', visual_config: { x: 'month', y, money: [] }, builder };
  const schema = shopSchema();
  const draft = {
    builder: { active: true, labels: buildLabelIndex(shopLabels, schema), schema: schemaQuery('ready', schema) },
    form, filters: [status], values: { status: ['late'] },
  } as unknown as CardDraft;
  const answer = { form: draft.form, preview: { result: drawn, values: { status: ['paid'] } } as unknown as CardDraft['preview'], old: false };
  return mount('', {}, () => <PreviewDrill draft={draft} answer={answer}>{(rows) => <Mark>{rows}</Mark>}</PreviewDrill>);
}

test('the rows of a mark are asked for with the values its drawing was, whatever is picked since', async () => {
  const page = await preview(monthly, ['n']);
  await page.press('Open');
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.calls[0]?.[1]).toMatchObject({ values: { status: ['paid'] } });
});

test.each([['asc', 'builder.rows_up_to'], ['desc', 'builder.rows_from']] as const)('a mark of a total going %s says how far its rows go', async (dir, key) => {
  const page = await preview({ ...monthly, running: true, sort: [{ by: { result: 'month' }, dir }] }, ['n']);
  await page.press('Open');
  expect(page.host.textContent).toContain(`: ${t(key).replace('{value}', 'فبراير 2024')}`);
});

test('beside a running total an average opens its own month', async () => {
  const page = await preview({ ...monthly, running: true }, ['mean']);
  await page.press('Open');
  expect(page.host.textContent).toContain(': فبراير 2024');
});

test('a drawing of a running total and an average opens nothing', async () => {
  expect((await preview({ ...monthly, running: true }, ['n', 'mean'])).host.textContent).toBe('shut');
});

test('rows the server cut say so beside their number', async () => {
  behind = { columns: ['id'], rows: Array.from({ length: 10 }, (_, id) => [id]), truncated: true };
  const page = await preview(monthly, ['n']);
  await page.press('Open');
  expect(page.host.textContent).toContain(t('table.truncated'));
});
