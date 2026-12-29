import { describe, expect, it, test } from 'vitest';

import { defaultBreakdownName, defaultMeasureName, isWritten, nameToSave } from './defaultNames';
import { DIALECTS, nameFits } from './dialect';
import { MYSQL } from './testDefs';

describe('default result names', () => {
  it('names a measure by its function and column, and a count by its own word', () => {
    expect(defaultMeasureName(MYSQL, { fn: 'sum', column: { table: 'orders', name: 'total' } }, [])).toBe('sum_total');
    expect(defaultMeasureName(MYSQL, { fn: 'avg', column: { computed: 'net' } }, [])).toBe('avg_net');
    expect(defaultMeasureName(MYSQL, { fn: 'count' }, [])).toBe('count');
  });

  it('names a breakdown by its period, or by its column when it has none', () => {
    expect(defaultBreakdownName(MYSQL, { column: { table: 'orders', name: 'created_at' }, bucket: 'month' }, [])).toBe('month');
    expect(defaultBreakdownName(MYSQL, { column: { table: 'orders', name: 'status' }, bucket: null }, [])).toBe('status');
  });

  it('does not repeat a name the question already has', () => {
    expect(defaultMeasureName(MYSQL, { fn: 'count' }, ['count'])).toBe('count_2');
    expect(defaultBreakdownName(MYSQL, { column: { table: 'o', name: 'd' }, bucket: 'day' }, ['day', 'day_2'])).toBe('day_3');
  });
});

const total = { table: 'orders', name: 'total' };
const byDate = { column: { table: 'orders', name: 'created_at' }, bucket: 'week' } as const;

test('a name is written by somebody when no function or period of its column would give it', () => {
  const written = (as: string) => isWritten({ fn: 'avg', column: total, as });
  expect(['avg_total', 'avg_total_2', 'sum_total', 'count'].map(written)).toEqual([false, false, false, false]);
  expect(['المبيعات', 'sales', 'avg_total_net', 'avg_total_'].map(written)).toEqual([true, true, true, true]);
  expect(['week', 'month_2', 'created_at'].map((as) => isWritten({ ...byDate, as }))).toEqual([false, false, false]);
  expect(isWritten({ ...byDate, as: 'period' })).toBe(true);
  expect(isWritten({ fn: 'count', as: 'count_3' })).toBe(false);
  // Cut to a length, a long column's name is still the one given here.
  const long = { computed: 'x'.repeat(64) };
  expect(isWritten({ fn: 'sum', column: long, as: defaultMeasureName(MYSQL, { fn: 'sum', column: long }, []) })).toBe(false);
});

test('a name given here fits the database whole, with room for a number after it, and no database takes it for a written one', () => {
  const column = { table: 'الطلبات', name: 'إجمالي_المبيعات_بعد_الخصم_والضريبة' };
  for (const d of Object.values(DIALECTS)) {
    const sum = defaultMeasureName(d, { fn: 'sum', column }, []);
    const second = defaultMeasureName(d, { fn: 'sum', column }, [sum]);
    const split = defaultBreakdownName(d, { column, bucket: null }, []);
    expect(second).toBe(`${sum}_2`);
    expect([sum, second, split].map((name) => nameFits(d, name))).toEqual([true, true, true]);
    expect([sum, second].map((as) => isWritten({ fn: 'sum', column, as }))).toEqual([false, false]);
    expect(isWritten({ column, bucket: null, as: split })).toBe(false);
  }
  // MySQL counts characters and not bytes, so the name stays whole there.
  expect(defaultMeasureName(MYSQL, { fn: 'sum', column }, [])).toBe(`sum_${column.name}`);
});

test('a result is saved under what somebody typed, else under the name of its choice, and a saved question keeps its own', () => {
  const sum = { fn: 'sum', column: total, as: 'sum_total' } as const;
  expect(nameToSave('المبيعات', sum, 'avg_total', ['sum_total'])).toBe('المبيعات');
  expect(nameToSave('', sum, 'avg_total')).toBe('avg_total');
  expect(nameToSave('', sum, 'avg_total', ['sum_total'])).toBe('sum_total');
  // A written name that was taken off is not one to go back to.
  expect(nameToSave('', { ...sum, as: 'sales' }, 'sum_total', ['sales'])).toBe('sum_total');
});
