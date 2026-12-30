import { describe, expect, it } from 'vitest';

import type { BuilderDef } from '../../api/builder';
import type { DashboardFilter, SourceKind } from '../../api/types';
import clickhouse from './cases.clickhouse.json';
import rawCases from './cases.json';
import moreCases from './cases.more.json';
import postgres from './cases.postgres.json';
import presto from './cases.presto.json';
import sqlite from './cases.sqlite.json';
import trino from './cases.trino.json';
import { formula } from './ComputedPanel';
import { answers, DIALECTS } from './dialect';
import { filterProblems } from './filterCheck';
import { generateSql } from './generate';
import { quoteName } from './sqlText';
import { joinCounts } from './stageQuery';
import { contractDef } from './testDefs';
import { validateBuilderDef } from './validate';

// cases.json is shared with the Rust import tool, so its shape is the contract: a name, the definition,
// the dashboard filters it needs, and the exact SQL on MySQL and MariaDB. cases.more.json holds what the import
// has no use for, in the same shape.
interface BuilderCase {
  name: string;
  filters?: Pick<DashboardFilter, 'name' | 'kind'>[];
  def: BuilderDef;
  sql: string;
}

const cases = rawCases as unknown as BuilderCase[];
const all = [...cases, ...(moreCases as unknown as BuilderCase[])];

/** What another kind of database makes of the same cases: SQL a person writes is its own there, and null is a refusal. */
interface Expected {
  exprs: Record<string, string>;
  sql: Record<string, string | null>;
}

const EXPECTED: Record<Exclude<SourceKind, 'mysql'>, Expected> = { postgres, sqlite, clickhouse, trino, presto };
const OTHERS = Object.keys(EXPECTED) as Exclude<SourceKind, 'mysql'>[];

function withExprs(def: BuilderDef, exprs: Expected['exprs']): BuilderDef {
  const computed = def.computed.map((column) => ({ ...column, expr: exprs[column.name] ?? column.expr }));
  return { ...def, computed, ...(def.source && { source: withExprs(def.source, exprs) }) };
}

describe('the shared cases on MySQL', () => {
  it.each(all.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(validateBuilderDef(c.def)).toEqual([]);
    expect(filterProblems(c.def, c.filters ?? [])).toEqual([]);
    expect(generateSql(DIALECTS.mysql, c.def).sql).toBe(c.sql);
  });

  it('has unique names', () => {
    expect(new Set(all.map((c) => c.name)).size).toBe(all.length);
  });

  it('writes no line break at the end and no semicolon', () => {
    for (const c of all) {
      expect(c.sql.endsWith('\n') || c.sql.endsWith(';')).toBe(false);
    }
  });
});

describe.each(OTHERS)('the shared cases on %s', (kind) => {
  const { exprs, sql } = EXPECTED[kind];

  it.each(all.map((c) => [c.name, c] as const))('%s', (name, c) => {
    const def = withExprs(c.def, exprs);
    expect(answers(DIALECTS[kind], def)).toBe(sql[name] !== null);
    if (sql[name] !== null) expect(generateSql(DIALECTS[kind], def).sql).toBe(sql[name]);
  });

  it('expects every case and no other', () => {
    expect(Object.keys(sql).sort()).toEqual(all.map((c) => c.name).sort());
  });

  // The server's tests run these texts on a real database, so what the screens write has to be the same.
  it('has the expressions the screens write', () => {
    const d = DIALECTS[kind];
    const column = (name: string) => `${quoteName(d, 'orders')}.${quoteName(d, name)}`;
    expect(formula(d, column('id'), 'divide', column('customer_id'), false)).toBe(exprs.ratio);
    expect(formula(d, column('total'), 'discount', '15', true)).toBe(exprs.reduced);
    expect(joinCounts(d, contractDef(), 0).all.computed[0]?.expr).toBe(exprs.matched);
  });
});

describe('what cases.json covers', () => {
  const defs = cases.map((c) => c.def);
  const ops = new Set(defs.flatMap((def) => def.conditions.map((cond) => cond.op)));

  it('every condition operation', () => {
    const all = [
      'is', 'is_not', 'contains', 'starts_with', 'empty', 'not_empty', 'eq', 'ne', 'gt', 'gte', 'lt', 'lte',
      'between', 'on', 'before', 'after', 'last', 'null', 'not_null', 'filter', 'filter_range', 'filter_month',
    ];
    expect(all.filter((op) => !ops.has(op as never))).toEqual([]);
  });

  it('every bucket, function and join kind', () => {
    const buckets = new Set(defs.flatMap((def) => def.breakdowns.map((b) => b.bucket)));
    expect(['day', 'week', 'month', 'quarter', 'year', null].filter((b) => !buckets.has(b as never))).toEqual([]);
    const fns = new Set(defs.flatMap((def) => def.measures.map((m) => m.fn)));
    expect(['count', 'distinct', 'sum', 'avg', 'min', 'max'].filter((f) => !fns.has(f as never))).toEqual([]);
    const kinds = new Set(defs.flatMap((def) => def.joins.map((j) => j.kind)));
    expect([...kinds].sort()).toEqual(['inner', 'left']);
  });

  it('every last unit with and without the current one', () => {
    const lasts = defs.flatMap((def) => def.conditions).filter((cond) => cond.op === 'last');
    const seen = new Set(lasts.map((cond) => `${cond.unit}:${String(cond.current)}`));
    for (const unit of ['day', 'month', 'quarter', 'year']) {
      expect(seen).toContain(`${unit}:true`);
      expect(seen).toContain(`${unit}:false`);
    }
  });

  it('computed columns in a condition, a measure, a breakdown and the rows', () => {
    const uses = (pick: (def: BuilderDef) => unknown[]) =>
      defs.some((def) => pick(def).some((item) => JSON.stringify(item).includes('"computed"')));
    expect(uses((def) => def.conditions)).toBe(true);
    expect(uses((def) => def.measures)).toBe(true);
    expect(uses((def) => def.breakdowns)).toBe(true);
    expect(uses((def) => def.columns)).toBe(true);
  });

  it('rows with and without columns, and the contract example first', () => {
    expect(defs.some((def) => def.columns.length === 0 && def.measures.length === 0)).toBe(true);
    expect(defs.some((def) => def.columns.length > 0)).toBe(true);
    expect(cases[0]?.name).toBe('contract example');
  });
});
