import { expect, test } from 'vitest';

import type { BuilderCondition, BuilderDef } from '../../api/builder';
import { builderSql } from '../builder/builderSql';
import { bareDef, contractDef, MYSQL } from '../builder/testDefs';
import { shopSchema } from '../builder/testSchema';
import { cellChoices, drillQuestion, reachOf, textColumn } from './drillQuestion';
import points from './points.json';

/** The rows behind a mark of a drawing of these columns. */
function opened(def: BuilderDef, drawn: string[], name: string, value: string) {
  const reach = reachOf(def, drawn);
  return reach && drillQuestion(def, shopSchema(), name, value, reach);
}

// points.json is shared with the live suite, which asks both questions of every kind of server: the number at the
// point has to be the number of rows it opens, and their ids the same.
test.each(points)('$name opens the rows it counts', ({ question, value, rows }) => {
  const def = { ...bareDef(), ...question } as BuilderDef;
  expect(opened(def, ['n'], 'part', value)).toEqual({ ...bareDef(), ...rows });
});

test('a monthly point keeps the filters and joins and includes the last day of February', () => {
  const def = contractDef();
  const detail = opened(def, ['revenue'], 'month', '2024-02-01');
  expect(detail?.conditions.slice(0, -1)).toEqual(def.conditions);
  expect(detail?.conditions.at(-1)).toMatchObject({ op: 'between', values: ['2024-02-01', '2024-02-29'] });
  expect(detail?.joins).toEqual(def.joins);
  expect(detail?.measures).toEqual([]);
  expect(detail?.sort).toEqual([{ by: { table: 'orders', name: 'created_at' }, dir: 'desc' }]);
  expect(def.measures.length).toBeGreaterThan(0);
  expect(opened(def, ['revenue'], 'other', '2024-02-01')).toBeNull();
  expect(opened(def, ['revenue'], 'month', 'invalid')).toBeNull();
});

test('a cell uses the original text, keeps joins and targets the right table', () => {
  const def = bareDef();
  const schema = shopSchema();
  const status = { table: 'orders', name: 'status' };
  expect(textColumn(def, schema, 'status')).toEqual(status);
  expect(textColumn(def, schema, 'id')).toBeNull();
  const { filter, group } = cellChoices(def, status, 'active');
  expect(filter?.conditions).toEqual([{ column: status, op: 'is', values: ['active'] }]);
  expect(group?.measures[0]).toEqual({ fn: 'count', as: 'row_count' });
  expect(group?.breakdowns[0]?.column).toEqual(status);
  def.joins = contractDef().joins;
  const city = { table: 'customers', name: 'city' };
  def.columns = [status, city];
  expect(textColumn(def, schema, 'city')).toEqual(city);
  expect(cellChoices(def, city, 'جدة').group?.joins).toEqual(def.joins);
  expect(textColumn(contractDef(), schema, 'city')).toBeNull();
  expect(def.conditions).toEqual([]);
});

test('a value pressed in a cell always applies, also where any one condition is enough', () => {
  const column = { table: 'orders', name: 'status' };
  const status = (value: string): BuilderCondition => ({ column, op: 'is', values: [value] });
  const def: BuilderDef = { ...bareDef(), conditions: [status('new'), status('paid')], any_of: 2 };
  const { filter, group } = cellChoices(def, column, 'paid');
  if (!filter) throw new Error('refused');
  expect(builderSql(MYSQL, filter)).toContain(
    "WHERE ((`orders`.`status` = 'new') OR (`orders`.`status` = 'paid'))\n  AND (`orders`.`status` = 'paid')",
  );
  expect(group).toMatchObject({ conditions: def.conditions, any_of: 2 });
  // Counted after it, the question is still about that value alone.
  expect(cellChoices(filter, column, 'paid').group).toMatchObject({ conditions: filter.conditions, any_of: 2 });
});

test('beside a running total an average still counts its own month, and a drawing of both says neither', () => {
  const column = { table: 'orders', name: 'created_at' };
  const def: BuilderDef = { ...contractDef(), conditions: [], running: true };
  def.measures = [{ fn: 'count', as: 'n' }, { fn: 'avg', column: { table: 'orders', name: 'total' }, as: 'mean' }];
  expect(opened(def, ['mean'], 'month', '2024-02-01')?.conditions).toEqual([{ column, op: 'between', values: ['2024-02-01', '2024-02-29'] }]);
  expect(opened(def, ['n'], 'month', '2024-02-01')?.conditions).toEqual([{ column, op: 'before', values: ['2024-03-01'] }, { column, op: 'null' }]);
  expect(opened(def, ['n', 'mean'], 'month', '2024-02-01')).toBeNull();
});

test('a group drawn as its own height opens itself, beside a running total too', () => {
  const total = { table: 'orders', name: 'total' };
  const def: BuilderDef = { ...bareDef(), measures: [{ fn: 'count', as: 'n' }], breakdowns: [{ column: total, bucket: null, as: 'part' }], running: true };
  expect(opened(def, ['part'], 'part', '5')?.conditions).toEqual([{ column: total, op: 'eq', values: ['5'] }]);
  expect(opened(def, ['part', 'n'], 'part', '5')).toBeNull();
  expect(opened(def, [], 'part', '5')).toBeNull();
});

test('a total opens nothing where no condition could name its rows', () => {
  const def: BuilderDef = { ...bareDef(), measures: [{ fn: 'count', as: 'n' }], running: true };
  // Nothing here says which words come before others.
  const words = { ...def, breakdowns: [{ column: { table: 'orders', name: 'status' }, bucket: null, as: 'part' }] };
  expect(opened(words, ['n'], 'part', 'paid')).toBeNull();
  // The rows with no value are a choice already, and a question holds one.
  expect(opened({ ...contractDef(), running: true, any_of: 2 }, ['revenue'], 'month', '2024-02-01')).toBeNull();
});

test('a mark of one moment opens nothing, since a condition names no less than a day', () => {
  const def: BuilderDef = { ...bareDef(), measures: [{ fn: 'count', as: 'n' }], breakdowns: [{ column: { table: 'orders', name: 'created_at' }, bucket: null, as: 'part' }] };
  expect(opened(def, ['n'], 'part', '2024-03-05T09:00:00')).toBeNull();
  // A column of days has no more than the day to say.
  expect(opened(def, ['n'], 'part', '2024-03-05')?.conditions).toMatchObject([{ op: 'on', values: ['2024-03-05'] }]);
});

test('a numeric bin excludes its upper bound, below zero too', () => {
  const def = contractDef();
  def.breakdowns = [{ column: { table: 'orders', name: 'total' }, bucket: null, as: 'low' }];
  def.bin_width = 10;
  def.any_of = 2;
  const bin = opened(def, ['revenue'], 'low', '-10');
  expect(bin?.conditions.slice(-2)).toMatchObject([{ op: 'gte', values: ['-10'] }, { op: 'lt', values: ['0'] }]);
  expect(bin?.any_of).toBe(2);
  expect(bin?.bin_width).toBeUndefined();
});
