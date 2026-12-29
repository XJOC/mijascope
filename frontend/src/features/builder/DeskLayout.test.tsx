import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, test, vi } from 'vitest';

import type { BuilderCondition, BuilderDef } from '../../api/builder';
import type { DashboardFilter } from '../../api/types';
import { t, type MessageKey } from '../../i18n';
import { formula } from './ComputedPanel';
import { emptyDef } from './defOps';
import { DIALECTS } from './dialect';
import { buildLabelIndex } from './labels';
import { findMissing } from './missing';
import DeskLayout, { type DeskLayoutProps } from './DeskLayout';
import { shopSchema } from './testSchema';
import { schemaQuery } from './testShelf';
import { bareDef, contractDef, MYSQL } from './testDefs';

// The start page is its own file with its own tests.
vi.mock('./TableStart', () => ({ TableStart: () => 'start-stub' }));

const filters: DashboardFilter[] = [{ name: 'city', label: 'المدينة', kind: 'text', multiple: true, allowed_values: [] }];

function desk(change: Partial<DeskLayoutProps>): string {
  const props: DeskLayoutProps = {
    def: contractDef(),
    onDef: () => undefined,
    projectId: 1,
    dialect: MYSQL,
    filters,
    schema: schemaQuery('ready'),
    labels: new Map(),
    kept: [],
    missing: [],
    admin: true,
    shape: 'seamed',
    head: 'head-slot',
    database: 'database-slot',
    display: 'display-slot',
    entries: [],
    answer: ({ more }) => <>{more}answer-slot</>,
    onBoard: false,
    isNew: false,
    onShow: () => undefined,
    onSql: undefined,
    ...change,
  };
  return renderToStaticMarkup(
    <MemoryRouter>
      <DeskLayout {...props} />
    </MemoryRouter>,
  );
}

function render(def: BuilderDef, state: 'ready' | 'loading' | 'failed' = 'ready', labels = buildLabelIndex(undefined, shopSchema())): string {
  return desk({ def, schema: schemaQuery(state), labels, missing: findMissing(MYSQL, def, shopSchema(), filters) });
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('with no table the desk gives way to the start page', () => {
  const html = render(emptyDef());
  expect(html).toContain('start-stub');
  expect(html).not.toContain('answer-slot');
});

test('a question shows its steps one under another, with a pill for each choice', () => {
  const html = render(contractDef());
  for (const title of ['desk.row_table', 'desk.row_measure', 'desk.row_breakdown', 'desk.row_condition', 'desk.row_sort'] as const) {
    expect(html).toContain(`aria-label="${t(title)}"`);
  }
  const words = text(html);
  expect(words).toContain('completed');
  expect(words).toContain(t('builder.preset.last_12_months'));
  expect(words).toContain(t('builder.fn.count'));
  expect(words).toContain(t('desk.bucket.month'));
  // Two or more conditions say they hold together.
  expect(words).toContain(t('builder.conditions_all'));
  expect(html).toContain('answer-slot');
});

test('a new question is asked on a page of its steps, and has no answer beside them until it is asked for', () => {
  const html = desk({ def: bareDef(), isNew: true });
  expect(html).toContain(`>${t('desk.show_answer')}</button>`);
  expect(html).not.toContain('answer-slot');
  // The order and the shown columns wait for the answer.
  for (const later of ['data-zone="sort"', t('shelf.all_columns')]) {
    expect(html).not.toContain(later);
    expect(desk({ def: bareDef() })).toContain(later);
  }
  // One saved already, and one that came with its calculation, stand beside their answer.
  for (const over of [{ def: bareDef() }, { isNew: true }]) {
    expect(desk(over)).toContain('answer-slot');
    expect(desk(over)).not.toContain(t('desk.show_answer'));
  }
});

test('the database of a new question stands in the step of its table', () => {
  const html = desk({ def: bareDef(), isNew: true });
  const table = html.slice(html.indexOf('data-zone="table"'), html.indexOf('data-zone="measure"'));
  expect(table).toContain('database-slot');
  expect(html.split('database-slot')).toHaveLength(2);
});

test('an empty step of a new question offers ready choices, and the steps beside an answer do not', () => {
  const asked = text(desk({ def: bareDef(), isNew: true }));
  const ready = [`${t('builder.fn.sum')} total`, t('desk.bucket.month'), t('builder.preset.this_month')];
  for (const words of ready) expect(asked).toContain(words);
  const beside = text(desk({ def: bareDef() }));
  for (const words of ready) expect(beside).not.toContain(words);
});

test('joined, the steps and the answer are one sheet; spaced, two cards, except around a card on its board', () => {
  const seamed = desk({ shape: 'seamed' });
  const spaced = desk({ shape: 'spaced' });
  expect(seamed).toContain('data-shape="seamed"');
  expect(seamed).toContain('on-sheet bg-panel');
  expect(spaced).toContain('data-shape="spaced"');
  expect(spaced).not.toContain('on-sheet');
  expect(spaced).toContain('rounded-sheet bg-panel max-phone:overflow-clip');
  expect(desk({ shape: 'spaced', onBoard: true })).not.toContain('rounded-sheet bg-panel max-phone:overflow-clip');
  for (const html of [seamed, spaced]) expect(html).toContain('head-slot');
});

test('a choice opens its editor, and what can be done without has a remove mark that names it', () => {
  const def = contractDef();
  const html = render(def);
  const marks = (key: 'desk.remove_measure' | 'desk.remove_breakdown' | 'desk.remove_condition') => html.split(`aria-label="${t(key)}`).length - 1;
  expect(html).toContain('aria-haspopup="dialog"');
  expect([marks('desk.remove_measure'), marks('desk.remove_breakdown'), marks('desk.remove_condition')]).toEqual([def.measures.length, def.breakdowns.length, def.conditions.length]);
});

test('a column that left the table turns its pill red, struck through, and the step explains it', () => {
  const def: BuilderDef = { ...bareDef(), conditions: [{ column: { table: 'orders', name: 'channel' }, op: 'is', values: ['web'] }] };
  const html = render(def);
  expect(html).toContain('bg-down-wash text-down');
  expect(html).toContain('line-through');
  expect(text(html)).toContain(t('builder.gone'));
  expect(text(html)).toContain(t('builder.missing_column').split('{column}')[0] ?? '');
  expect(text(html)).toContain(t('builder.remedy.condition'));
});

test.each<[string, BuilderCondition, MessageKey]>([
  ['the dashboard lost', { column: { table: 'orders', name: 'status' }, op: 'filter', filter: 'region' }, 'builder.missing_filter'],
  ['of another kind', { column: { table: 'orders', name: 'created_at' }, op: 'filter_month', filter: 'city' }, 'builder.missing_filter_kind'],
])('a filter %s marks its condition, and calls no column gone that is still there', (_, condition, note) => {
  const html = render({ ...bareDef(), conditions: [condition] });
  expect(html).toContain('bg-down-wash text-down');
  expect(text(html)).toContain(t(note).split('{filter}')[1] ?? note);
  expect(html).not.toContain('line-through');
  expect(text(html)).not.toContain(t('builder.gone'));
  // Its editor has no other column to pick, only a fixed value in the filter's place.
  expect(text(html)).toContain(t('builder.remedy.filter'));
  expect(text(html)).not.toContain(t('builder.remedy.condition'));
});

test('what is wrong with a filter calls it what its pill calls it, and a lost one by the name that is left', () => {
  const note = (condition: BuilderCondition) => /<p[^>]*text-down[^>]*>(.*?)<\/p>/.exec(render({ ...bareDef(), conditions: [condition] }))?.[1] ?? '';
  const kind = note({ column: { table: 'orders', name: 'created_at' }, op: 'filter_month', filter: 'city' });
  expect(kind.replace(/<[^>]+>/g, '')).toContain(t('roles.quoted').replace('{name}', 'المدينة'));
  expect(kind).not.toContain('city');
  expect(text(note({ column: { table: 'orders', name: 'status' }, op: 'filter', filter: 'region' }))).toContain('region');
});

test('a pill says the admin name alone, and the original where there is none', () => {
  const schema = shopSchema();
  const labels = buildLabelIndex({ tables: [{ name: 'orders', label: 'الطلبات', columns: [{ name: 'status', label: 'الحالة' }] }] }, schema);
  const def: BuilderDef = { ...bareDef(), conditions: [{ column: { table: 'orders', name: 'status' }, op: 'is', values: ['paid'] }] };
  const words = text(render(def, 'ready', labels));
  expect(words).toContain('الحالة');
  expect(words).not.toContain('status');
  const plain = text(render(def));
  expect(plain).toContain('status');
  expect(plain).not.toContain('الحالة');
});

test('while the tables are read each step is a skeleton', () => {
  const loading = render(bareDef(), 'loading');
  expect(loading).toContain('aria-busy="true"');
  expect(loading).not.toContain(t('builder.measure_add'));
});

test('tables that could not be read leave their reason alone on the sheet, with a retry and the way to another database', () => {
  const failed = render(bareDef(), 'failed');
  expect(failed).toContain('role="alert"');
  expect(failed).toContain(`>${t('builder.retry')}</button>`);
  for (const kept of ['head-slot', 'database-slot']) expect(failed).toContain(kept);
  // Neither the empty steps nor an answer that asks for a run nobody can press.
  for (const gone of ['<aside', 'answer-slot']) expect(failed).not.toContain(gone);
});

test('one number alone has no order, and plain rows and groups have one', () => {
  const sum: BuilderDef = { ...bareDef(), measures: [{ fn: 'sum', column: { table: 'orders', name: 'total' }, as: 'sum_total' }] };
  const step = `data-zone="sort"`;
  expect(render(sum)).not.toContain(step);
  expect(render({ ...sum, limit: 5 })).toContain(step);
  expect(render(bareDef())).toContain(step);
  expect(render(contractDef())).toContain(step);
});

test('conditions say how they hold together, and a breakdown says how it is read', () => {
  const def = contractDef();
  const html = render({ ...def, any_of: 2, running: true });
  expect(html).toContain(t('builder.conditions_any'));
  expect(html).toContain(t('builder.filter_note'));
  expect(html).toContain(t('desk.running'));
  expect(render(def)).not.toContain(t('desk.running'));
});

test('where any one condition is enough, the one that always applies says so', () => {
  const def = contractDef();
  const always = t('builder.conditions_always');
  const [first, second, board] = def.conditions;
  if (!first || !second || !board) throw new Error('missing fixture');
  expect(render({ ...def, any_of: 2 })).not.toContain(always);
  const html = render({ ...def, conditions: [first, second, { column: { table: 'orders', name: 'total' }, op: 'gt', values: ['100'] }, board], any_of: 2 });
  // Once, on the third: a note speaks for the filter.
  expect(html.split(always)).toHaveLength(2);
  expect(html.indexOf(always)).toBeGreaterThan(html.indexOf('100'));
  expect(html).toContain(t('builder.filter_note'));
});

test('quick calculations reject invalid operands and protect division', () => {
  expect(formula(MYSQL, 'amount', 'divide', '0', true)).toBe('');
  expect(formula(MYSQL, 'amount', 'plus', '1 + 10', true)).toBe('');
  expect(formula(MYSQL, 'amount', 'divide', 'units', false)).toBe('amount / NULLIF(units, 0)');
  expect(formula(MYSQL, 'amount', 'discount', '15', true)).toBe('amount * (1 - 15 / 100)');
});

test('where whole numbers divide to a whole number, a quick calculation keeps the fraction', () => {
  expect(formula(DIALECTS.postgres, 'amount', 'divide', 'units', false)).toBe('CAST(amount AS NUMERIC) / NULLIF(units, 0)');
  expect(formula(DIALECTS.sqlite, 'amount', 'divide', 'units', false)).toBe('CAST(amount AS REAL) / NULLIF(units, 0)');
  for (const kind of ['postgres', 'sqlite'] as const) {
    expect(formula(DIALECTS[kind], 'amount', 'discount', '15', true)).toBe('amount * (1 - 15 / 100.0)');
    expect(formula(DIALECTS[kind], 'amount', 'plus', 'units', false)).toBe('amount + units');
  }
});
