import { expect, test } from 'vitest';

import { builderSql } from './builderSql';
import { joinCounts, stageQuery } from './stageQuery';
import { contractDef, MYSQL } from './testDefs';
import { validateBuilderDef } from './validate';

test('the sample ends at the chosen step without changing the saved query', () => {
  const def = contractDef();
  const saved = builderSql(MYSQL, def);
  expect(stageQuery(def, 'source').joins).toEqual([]);
  expect(stageQuery(def, 0).conditions).toEqual([]);
  expect(stageQuery(def, 'filter').measures).toEqual([]);
  expect(stageQuery(def, 'summary').sort).toEqual([]);
  for (const stage of ['source', 0, 'filter', 'summary'] as const) {
    expect(stageQuery(def, stage).limit).toBe(10);
    expect(validateBuilderDef(stageQuery(def, stage))).toEqual([]);
  }
  expect(builderSql(MYSQL, def)).toBe(saved);
});

test('the sample of a running total adds up in the direction of the answer', () => {
  const def = { ...contractDef(), running: true, sort: [{ by: { result: 'month' }, dir: 'desc' as const }] };
  const total = /SUM\(COUNT\(\*\)\) OVER \(.*\)/;
  const whole = total.exec(builderSql(MYSQL, def))?.[0];
  expect(whole).toContain('DESC ROWS UNBOUNDED PRECEDING');
  expect(builderSql(MYSQL, stageQuery(def, 'summary'))).toContain(whole);
});

test('join counts compare matching output rows and left rows even for an inner join', () => {
  const def = contractDef();
  def.joins = def.joins.map((join) => ({ ...join, kind: 'inner' }));
  const counts = joinCounts(MYSQL, def, 0);
  expect(counts.before.joins).toHaveLength(0);
  expect(builderSql(MYSQL, counts.all)).toContain('LEFT JOIN');
  expect(builderSql(MYSQL, counts.all)).toContain('IS NOT NULL');
  expect(builderSql(MYSQL, counts.misses)).toContain('IS NULL');
  for (const value of Object.values(counts)) expect(validateBuilderDef(value)).toEqual([]);
});

test('a right join counts and samples the added table', () => {
  const def = contractDef();
  const join = def.joins[0];
  if (!join) throw new Error('missing fixture');
  join.kind = 'right_outer';
  const counts = joinCounts(MYSQL, def, 0);
  expect(counts.before.table).toBe('customers');
  expect(builderSql(MYSQL, counts.all)).toContain('RIGHT OUTER JOIN');
  expect(builderSql(MYSQL, counts.misses)).toContain('WHERE `orders`.`customer_id` IS NULL');
  expect(counts.misses.columns).toEqual([{ table: 'customers', name: 'id' }]);
});
