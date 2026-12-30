import { expect, test } from 'vitest';

import type { BuilderDef } from '../../api/builder';
import type { DashboardFilter } from '../../api/types';
import { answers, DIALECTS, fill, nameFits } from './dialect';
import { nameProblem } from './fieldProblems';
import { filtersFor } from './FilterSource';
import { measureFns } from './fnWords';
import { generateSql } from './generate';
import { bareDef } from './testDefs';

const { mysql, postgres, sqlite, clickhouse } = DIALECTS;

test('what is put into a text is not read again for marks', () => {
  expect(fill('{x} LIKE {p}', { x: '`{p}`', p: "'$&{x}%'" })).toBe("`{p}` LIKE '$&{x}%'");
});

test('PostgreSQL cuts a name at 63 bytes, so a longer one is stopped where it is written', () => {
  const fits = 'م'.repeat(31);
  const all = [mysql, postgres, sqlite, clickhouse];
  expect(all.map((d) => nameFits(d, fits))).toEqual([true, true, true, true]);
  expect(all.map((d) => nameFits(d, `${fits}م`))).toEqual([true, false, true, true]);
  expect(nameProblem(postgres, `${fits}م`)).toBe('builder.err.name_bytes');
  expect(nameProblem(mysql, `${fits}م`)).toBeNull();
  // Too long for the contract as well: one message until it fits here, not another after the first cut.
  expect(nameProblem(postgres, 'م'.repeat(65))).toBe('builder.err.name_bytes');
  expect(nameProblem(mysql, 'م'.repeat(65))).toBe('builder.err.name_long');
  expect(nameProblem(postgres, '')).toBe('builder.err.required');
});

test('SQLite has no standard deviation, at any stage of a question', () => {
  const spread: BuilderDef = { ...bareDef(), measures: [{ fn: 'stddev', column: { table: 'orders', name: 'total' }, as: 'spread' }] };
  expect([mysql, postgres, sqlite, clickhouse].map((d) => answers(d, spread))).toEqual([true, true, false, true]);
  expect(answers(sqlite, { ...bareDef('result'), source: spread })).toBe(false);
  expect(measureFns(mysql)).toContain('stddev');
  expect(measureFns(sqlite)).toEqual(measureFns(mysql).filter((fn) => fn !== 'stddev'));
  // Without a function's name around it the column alone would be read, which is one row's value and no error.
  expect(generateSql(sqlite, spread).sql).toContain('STDDEV(');
});

test('a filter is offered for a column of its own type alone, but on MySQL', () => {
  const filter = (name: string, kind: DashboardFilter['kind']): DashboardFilter => ({ name, label: name, kind, multiple: false, allowed_values: [] });
  const filters = [filter('city', 'text'), filter('branch', 'number'), filter('from', 'date')];
  const names = (d: typeof mysql, kind: Parameters<typeof filtersFor>[1]) => filtersFor(d, kind, filters).map((item) => item.name);
  expect(names(mysql, 'number')).toEqual(['city', 'branch']);
  for (const strict of [postgres, sqlite, clickhouse]) {
    expect(names(strict, 'number')).toEqual(['branch']);
    expect(names(strict, 'text')).toEqual(['city']);
    expect(names(strict, 'date')).toEqual(['from']);
    expect(names(strict, 'other')).toEqual([]);
  }
});
