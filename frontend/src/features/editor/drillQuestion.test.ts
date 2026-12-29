import { expect, test } from 'vitest';

import type { BuilderCondition, BuilderDef } from '../../api/builder';
import { builderSql } from '../builder/builderSql';
import { bareDef, contractDef, MYSQL } from '../builder/testDefs';
import { shopSchema } from '../builder/testSchema';
import { cellChoices, drillQuestion, textColumn } from './drillQuestion';

test('a monthly point keeps the filters and joins and includes the last day of February', () => {
  const def = contractDef();
  const detail = drillQuestion(def, shopSchema(), 'month', '2024-02-01');
  expect(detail?.conditions.slice(0, -1)).toEqual(def.conditions);
  expect(detail?.conditions.at(-1)).toMatchObject({ op: 'between', values: ['2024-02-01', '2024-02-29'] });
  expect(detail?.joins).toEqual(def.joins);
  expect(detail?.measures).toEqual([]);
  expect(detail?.sort).toEqual([{ by: { table: 'orders', name: 'created_at' }, dir: 'desc' }]);
  expect(def.measures.length).toBeGreaterThan(0);
  expect(drillQuestion(def, shopSchema(), 'other', '2024-02-01')).toBeNull();
  expect(drillQuestion(def, shopSchema(), 'month', 'invalid')).toBeNull();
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

test('a point of a total going up opens the rows with no value too, since the total starts from them', () => {
  const def = { ...contractDef(), running: true };
  const column = { table: 'orders', name: 'created_at' };
  const up = drillQuestion(def, shopSchema(), 'month', '2024-02-01');
  expect(up?.conditions).toEqual([{ column, op: 'before', values: ['2024-03-01'] }, { column, op: 'null' }, ...def.conditions]);
  expect(up?.any_of).toBe(2);
  expect(up?.running).toBeUndefined();
  const down = drillQuestion({ ...def, sort: [{ by: { result: 'month' }, dir: 'desc' }] }, shopSchema(), 'month', '2024-02-01');
  expect(down?.conditions).toEqual([...def.conditions, { column, op: 'after', values: ['2024-01-31'] }]);
  expect(down?.any_of).toBeUndefined();
});

test('a total going up over numbers opens the rows with no value too, in ranges and one by one', () => {
  const column = { table: 'orders', name: 'total' };
  const def: BuilderDef = { ...bareDef(), measures: [{ fn: 'count', as: 'n' }], breakdowns: [{ column, bucket: null, as: 'low' }], running: true };
  const opened = (question: BuilderDef) => drillQuestion(question, shopSchema(), 'low', '10')?.conditions;
  expect(opened(def)).toEqual([{ column, op: 'lte', values: ['10'] }, { column, op: 'null' }]);
  expect(opened({ ...def, bin_width: 5 })).toEqual([{ column, op: 'lt', values: ['15'] }, { column, op: 'null' }]);
  // Nothing here says which words come before others.
  const words = [{ column: { table: 'orders', name: 'status' }, bucket: null, as: 'low' }];
  expect(opened({ ...def, breakdowns: words })).toBeUndefined();
  expect(opened({ ...def, breakdowns: words, running: false })).toEqual([{ column: words[0]?.column, op: 'is', values: ['10'] }]);
});

test('a total going up over a choice of conditions opens nothing: a question holds one choice', () => {
  const def = { ...contractDef(), running: true, any_of: 2 };
  expect(drillQuestion(def, shopSchema(), 'month', '2024-02-01')).toBeNull();
  const down = drillQuestion({ ...def, sort: [{ by: { result: 'month' }, dir: 'desc' }] }, shopSchema(), 'month', '2024-02-01');
  expect(down?.any_of).toBe(2);
});

test('a numeric bin excludes its upper bound', () => {
  const def = contractDef();
  def.breakdowns = [{ column: { table: 'orders', name: 'total' }, bucket: null, as: 'low' }];
  def.bin_width = 10;
  def.any_of = 2;
  const bin = drillQuestion(def, shopSchema(), 'low', '-10');
  expect(bin?.conditions.slice(-2)).toMatchObject([{ op: 'gte', values: ['-10'] }, { op: 'lt', values: ['0'] }]);
  expect(bin?.any_of).toBe(2);
  expect(bin?.bin_width).toBeUndefined();
});
