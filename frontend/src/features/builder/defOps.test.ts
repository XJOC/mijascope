import { describe, expect, it } from 'vitest';

import type { BuilderCondition, BuilderDef } from '../../api/builder';
import { builderSql } from './builderSql';
import {
  emptyDef,
  removeBreakdown,
  removeComputed,
  removeCondition,
  removeJoin,
  removeMeasure,
  saveBreakdown,
  saveCondition,
  saveMeasure,
  uniqueName,
  withReading,
  withTable,
} from './defOps';
import { bareDef, contractDef, MYSQL } from './testDefs';
import { validateBuilderDef } from './validate';

function twoJoins(): BuilderDef {
  return {
    ...bareDef(),
    joins: [
      { table: 'customers', kind: 'left', from: 'orders', column: 'customer_id', ref_column: 'id' },
      { table: 'cities', kind: 'left', from: 'customers', column: 'city_id', ref_column: 'id' },
    ],
    conditions: [
      { column: { table: 'cities', name: 'name' }, op: 'is', values: ['Riyadh'] },
      { column: { table: 'orders', name: 'status' }, op: 'is', values: ['paid'] },
    ],
    measures: [{ fn: 'distinct', column: { table: 'customers', name: 'id' }, as: 'buyers' }],
    breakdowns: [{ column: { table: 'cities', name: 'name' }, bucket: null, as: 'city' }],
    sort: [{ by: { result: 'city' }, dir: 'asc' }],
  };
}

describe('removing a join', () => {
  it('takes the joins that hang from it and every choice that used their columns', () => {
    const next = removeJoin(twoJoins(), 0);
    expect(next.joins).toEqual([]);
    expect(next.conditions).toEqual([{ column: { table: 'orders', name: 'status' }, op: 'is', values: ['paid'] }]);
    expect(next.measures).toEqual([]);
    expect(next.breakdowns).toEqual([]);
    expect(next.sort).toEqual([]);
    expect(validateBuilderDef(next)).toEqual([]);
  });

  it('keeps a join that does not depend on the removed one', () => {
    const next = removeJoin(twoJoins(), 1);
    expect(next.joins.map((j) => j.table)).toEqual(['customers']);
    expect(next.measures).toHaveLength(1);
    expect(next.breakdowns).toEqual([]);
  });
});

describe('removing a computed column', () => {
  it('takes the measure that read it and the sort by that measure', () => {
    const def = { ...contractDef(), sort: [{ by: { result: 'revenue' }, dir: 'desc' as const }] };
    const next = removeComputed(def, 0);
    expect(next.measures.map((m) => m.as)).toEqual(['orders_count']);
    expect(next.sort).toEqual([]);
    expect(validateBuilderDef(next)).toEqual([]);
  });
});

describe('the summary and the row columns', () => {
  it('a measure clears the row columns and the sorts by a plain column', () => {
    const def: BuilderDef = {
      ...bareDef(),
      columns: [{ table: 'orders', name: 'id' }],
      sort: [{ by: { table: 'orders', name: 'id' }, dir: 'desc' }],
    };
    const next = saveMeasure(def, null, { fn: 'count', as: 'n' });
    expect(next.columns).toEqual([]);
    expect(next.sort).toEqual([]);
    expect(validateBuilderDef(next)).toEqual([]);
  });

  it('removing the last summary choice drops the sort by its result', () => {
    const def = saveBreakdown(bareDef(), null, { column: { table: 'orders', name: 'created_at' }, bucket: 'month', as: 'month' });
    expect(def.sort).toEqual([{ by: { result: 'month' }, dir: 'asc' }]);
    expect(removeBreakdown(def, 0).sort).toEqual([]);
  });

  it('renaming a measure moves the sort that follows it', () => {
    const def = saveMeasure(bareDef(), null, { fn: 'count', as: 'n' });
    const sorted = { ...def, sort: [{ by: { result: 'n' }, dir: 'desc' as const }] };
    expect(saveMeasure(sorted, 0, { fn: 'count', as: 'total' }).sort).toEqual([{ by: { result: 'total' }, dir: 'desc' }]);
    expect(removeMeasure(sorted, 0).sort).toEqual([]);
  });
});

describe('the first date breakdown', () => {
  const byDate = { column: { table: 'orders', name: 'created_at' }, bucket: 'day' as const, as: 'day' };

  it('brings an ascending sort on itself, once', () => {
    const one = saveBreakdown(bareDef(), null, byDate);
    expect(one.sort).toEqual([{ by: { result: 'day' }, dir: 'asc' }]);
    const two = saveBreakdown(one, null, { ...byDate, as: 'day_2' });
    expect(two.sort).toHaveLength(1);
  });

  it('brings none for a breakdown by a plain column', () => {
    const next = saveBreakdown(bareDef(), null, { column: { table: 'orders', name: 'status' }, bucket: null, as: 'status' });
    expect(next.sort).toEqual([]);
  });
});

describe('the base table', () => {
  it('a different table starts a question with nothing carried over', () => {
    const next = withTable(contractDef(), 'products');
    expect(next).toEqual({ ...emptyDef(), table: 'products' });
  });

  it('the same table changes nothing', () => {
    const def = contractDef();
    expect(withTable(def, 'orders')).toBe(def);
  });
});

describe('uniqueName', () => {
  it('adds a number only when the name is taken', () => {
    expect(uniqueName('month', [])).toBe('month');
    expect(uniqueName('month', ['month'])).toBe('month_2');
    expect(uniqueName('month', ['month', 'month_2'])).toBe('month_3');
  });

  it('keeps the name within 64 characters', () => {
    const long = 'x'.repeat(80);
    expect(Array.from(uniqueName(long, [long.slice(0, 56)])).length).toBeLessThanOrEqual(64);
  });
});

it('ranges and running totals belong to a question with one breakdown, and leave with it', () => {
  const orders = withTable(emptyDef(), 'orders');
  const column = (name: string) => ({ table: 'orders', name });
  const counted = saveMeasure(orders, null, { fn: 'count', as: 'n' });
  const split = saveBreakdown(counted, null, { column: column('total'), bucket: null, as: 'total' });
  const read = withReading(split, { bin_width: 100, running: true });
  expect(read).toMatchObject({ bin_width: 100, running: true });
  expect(withReading(read, {})).not.toHaveProperty('bin_width');
  expect(withReading(read, {})).not.toHaveProperty('running');
  const two = saveBreakdown(read, null, { column: column('status'), bucket: null, as: 'status' });
  expect(two).not.toHaveProperty('bin_width');
  expect(two).not.toHaveProperty('running');
});

describe('the conditions any one of which is enough', () => {
  const orders = (name: string) => ({ table: 'orders', name });
  const status = (value: string): BuilderCondition => ({ column: orders('status'), op: 'is', values: [value] });
  const customer: BuilderCondition = { column: orders('customer_id'), op: 'eq', values: ['5'] };
  const board: BuilderCondition = { column: orders('status'), op: 'filter', filter: 'status' };
  /** New or paid, and customer 5 always. */
  const either = (): BuilderDef => ({ ...bareDef(), conditions: [status('new'), status('paid'), customer], any_of: 2 });

  it('are the same ones after the question is summarised', () => {
    const counted = saveMeasure(either(), null, { fn: 'count', as: 'n' });
    const next = saveBreakdown(counted, null, { column: orders('status'), bucket: null, as: 'status' });
    expect(next.any_of).toBe(2);
    expect(builderSql(MYSQL, next)).toContain(
      "WHERE ((`orders`.`status` = 'new') OR (`orders`.`status` = 'paid'))\n  AND (`orders`.`customer_id` = 5)",
    );
  });

  it('are fewer when one of them leaves, and what always applies never takes its place', () => {
    const three = { ...either(), conditions: [status('late'), ...either().conditions], any_of: 3 };
    expect(removeCondition(three, 1)).toMatchObject({ conditions: [status('late'), status('paid'), customer], any_of: 2 });
    expect(removeCondition(three, 3)).toMatchObject({ any_of: 3 });
    // One alone is no choice: it applies like the rest.
    expect(removeCondition(either(), 0).any_of).toBeUndefined();
  });

  it('lose the ones on a table that leaves', () => {
    const cities = twoJoins();
    const next = removeJoin({ ...cities, conditions: [...cities.conditions, status('new'), customer], any_of: 3 }, 1);
    expect(next.conditions).toEqual([status('paid'), status('new'), customer]);
    expect(next.any_of).toBe(2);
  });

  it('take in one that is added to them, and none that comes after what always applies', () => {
    const all = { ...either(), conditions: [status('new'), status('paid')] };
    expect(saveCondition(all, null, status('late')).any_of).toBe(3);
    expect(saveCondition(either(), null, status('late')).any_of).toBe(2);
    expect(saveCondition(all, null, board).any_of).toBe(2);
  });

  it('follow a condition that starts reading a filter', () => {
    expect(saveCondition(either(), 0, board).any_of).toBeUndefined();
    const three = { ...either(), conditions: [status('late'), ...either().conditions], any_of: 3 };
    expect(saveCondition(three, 1, board)).toMatchObject({ conditions: [status('late'), board, status('paid'), customer], any_of: 2 });
  });

  it('never gain what always applied, when it stops reading a filter', () => {
    expect(saveCondition(either(), 2, status('late'))).toMatchObject({ conditions: [status('new'), status('paid'), status('late')], any_of: 2 });
    // Every other condition with a value is an alternative here, and this one still is not.
    const last = { ...either(), conditions: [status('new'), status('paid'), board] };
    expect(saveCondition(last, 2, customer)).toMatchObject({ conditions: [status('new'), status('paid'), customer], any_of: 2 });
    // The first ones with a value are the alternatives, so it goes behind them.
    const among = { ...either(), conditions: [status('new'), board, status('paid')] };
    expect(saveCondition(among, 1, customer)).toMatchObject({ conditions: [status('new'), status('paid'), customer], any_of: 2 });
  });
});
