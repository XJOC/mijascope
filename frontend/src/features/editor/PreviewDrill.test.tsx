import { act, useContext, useState, type ReactNode } from 'react';
import { expect, test, vi } from 'vitest';

import type { BuilderDef } from '../../api/builder';
import type { DashboardFilter, PreviewSqlBody, QueryResult, VisualConfig } from '../../api/types';
import { t } from '../../i18n';
import { buildLabelIndex } from '../builder/labels';
import { bareDef } from '../builder/testDefs';
import { schemaQuery, shopLabels } from '../builder/testShelf';
import { shopSchema } from '../builder/testSchema';
import { CardContext, DrillContext } from '../dashboards/drillContext';
import { mount } from '../dashboards/linkedFixtures';
import { PreviewDrill } from './PreviewDrill';
import { useStandingAnswer } from './standingAnswer';
import { useCardDraft, type CardDraft } from './useCardDraft';
import { emptyWidget } from './widgetInput';

const orders = (name: string) => ({ table: 'orders', name });
const monthly: BuilderDef = {
  ...bareDef(), conditions: [{ column: orders('status'), op: 'filter', filter: 'status' }],
  measures: [{ fn: 'count', as: 'n' }, { fn: 'avg', column: orders('total'), as: 'mean' }],
  breakdowns: [{ column: orders('created_at'), bucket: 'month', as: 'part' }],
};
const drawn: QueryResult = { columns: ['part', 'n', 'mean'], rows: [['2024-01-01', 1, 10], ['2024-04-01', 2, 30]], truncated: false };
const status: DashboardFilter = { name: 'status', label: 'Status', kind: 'text', multiple: true, allowed_values: [] };
const automatic: VisualConfig = { x: null, y: [], money: [] };

/** Stands for the drawing: one mark, which says whether it opens anything. */
function Mark({ value, children }: { value: string; children: ReactNode }) {
  const { pick } = useContext(DrillContext);
  const { rows } = useContext(CardContext);
  const target = { column: 'part', value, filter: null, rows: true };
  const press = () => pick({ target, source: '', cardId: 0, point: { x: 0, y: 0, touch: false }, figure: null, returnTo: null });
  return <>{rows ? <button onClick={press}>Open</button> : 'shut'}{children}</>;
}

const PREVIEW = 'POST /api/v1/projects/1/preview-sql';

/** The page, and the newest question it asked. */
async function opened(content: () => ReactNode) {
  const page = await mount('', {}, content);
  const sent = vi.fn(fetch);
  vi.stubGlobal('fetch', sent);
  const question = () => JSON.parse(String(sent.mock.calls.at(-1)?.[1]?.body)) as PreviewSqlBody;
  const answer = (result: QueryResult) => page.reply(page.requests.lastIndexOf(PREVIEW), Response.json(result));
  return { ...page, question, answer };
}

/** An answer of a question as it is drawn, with these columns or those it takes by itself. */
function preview(builder: BuilderDef, y: string[], result = drawn) {
  const form = { ...emptyWidget(1, builder), title: 'Monthly', chart_type: 'line', visual_config: y.length ? { ...automatic, x: 'part', y } : automatic };
  const schema = shopSchema();
  const draft = {
    builder: { active: true, labels: buildLabelIndex(shopLabels, schema), schema: schemaQuery('ready', schema) }, form, filters: [status],
  } as unknown as CardDraft;
  const answer = { form: draft.form, preview: { result, asked: { values: { status: ['paid'] } } } as unknown as CardDraft['preview'], old: false };
  return opened(() => <PreviewDrill draft={draft} answer={answer}>{(rows) => <Mark value={String(result.rows.at(-1)?.[0])}>{rows}</Mark>}</PreviewDrill>);
}

/** A saved question in its editor, whose filter takes one value from the moment another answer is asked for. */
function Editor() {
  const [multiple, setMultiple] = useState(true);
  const saved = { title: 'Monthly', chart_type: 'line' as const, sql_query: '', visual_config: automatic, rows_sql: null, width: 12, height: 2, project_id: 1, builder: { ...monthly, running: true, measures: monthly.measures.slice(0, 1) } };
  const draft = useCardDraft(
    { saved, databases: [{ id: 1, name: 'shop', kind: 'mysql', is_active: true }], filters: [{ ...status, multiple }], backTo: '/', runPath: null, save: { run: () => undefined, pending: false, error: null } },
    1, { builder: false, table: null, needsDashboard: false }, 'admin',
  );
  const next = () => {
    setMultiple(false);
    draft.setValues({ status: ['late'] });
    draft.setForm((form) => ({ ...form, builder: monthly }));
  };
  return (
    <>
      <button onClick={() => draft.setValues({ status: ['paid', 'open'] })}>Pick</button>
      <button onClick={draft.run}>Run</button>
      <button onClick={next}>Next</button>
      <PreviewDrill draft={draft} answer={useStandingAnswer(draft)}>{(rows) => <Mark value="2024-01-01">{rows}</Mark>}</PreviewDrill>
    </>
  );
}

test('a point pressed while another answer is on its way opens the rows of the one that stands', async () => {
  const page = await opened(() => <Editor />);
  const quiet = () => act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  await page.reply(page.requests.indexOf('/api/v1/projects/1/schema'), Response.json(shopSchema()));
  await quiet();
  await page.answer({ ...drawn, columns: ['part', 'n'] });
  await page.press('Pick');
  await page.press('Run');
  await page.answer({ columns: ['part', 'n'], rows: [['2024-01-01', 1], ['2024-02-01', 3]], truncated: false });
  await page.press('Next');
  await quiet();
  expect(page.question()).toMatchObject({ filters: [{ multiple: false }], values: { status: ['late'] } });
  await page.press('Open');
  const conditions = [{ op: 'before', values: ['2024-02-01'] }, { op: 'null' }, { op: 'filter' }];
  expect(page.question()).toMatchObject({ builder: { conditions, any_of: 2 }, filters: [{ multiple: true }], values: { status: ['paid', 'open'] } });
});

test.each<[string, Partial<BuilderDef>, string[], string]>([
  ['its own group', {}, ['n'], 'أبريل 2024'],
  ['its own group beside a total', { running: true }, ['mean'], 'أبريل 2024'],
  ['up to the end of its month', { running: true }, ['n'], 'حتى أبريل 2024'],
  ['up to the end of its quarter', { running: true, breakdowns: [{ column: orders('created_at'), bucket: 'quarter', as: 'part' }] }, ['n'], 'حتى يونيو 2024'],
  ['from its month on', { running: true, sort: [{ by: { result: 'part' }, dir: 'desc' }] }, ['n'], 'من أبريل 2024 فصاعدًا'],
])('the title over the rows says how far they go: %s', async (_, more, y, words) => {
  const page = await preview({ ...monthly, ...more }, y);
  await page.press('Open');
  expect(page.host.textContent).toContain(`: ${words}`);
  expect(page.question()).toMatchObject({ values: { status: ['paid'] } });
});

test('a band of a total going up stops short of the next one', async () => {
  const bands: BuilderDef = { ...monthly, measures: monthly.measures.slice(0, 1), breakdowns: [{ column: orders('total'), bucket: null, as: 'part' }], bin_width: 5, running: true };
  const page = await preview(bands, ['n'], { columns: ['part', 'n'], rows: [['0', 1], ['5', 3]], truncated: false });
  await page.press('Open');
  expect(page.host.textContent).toContain(': أقل من 10');
});

test('a drawing of a running total and an average opens nothing, also when it took them by itself', async () => {
  expect((await preview({ ...monthly, running: true }, [])).host.textContent).toBe('shut');
});

test('rows the server cut say so beside their number', async () => {
  const page = await preview(monthly, ['n']);
  await page.press('Open');
  await page.answer({ columns: ['id'], rows: Array.from({ length: 10 }, (_, id) => [id]), truncated: true });
  expect(page.host.textContent).toContain(t('table.truncated'));
});
