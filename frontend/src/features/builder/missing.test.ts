import { describe, expect, it } from 'vitest';

import type { BuilderDef } from '../../api/builder';
import { DIALECTS } from './dialect';
import { findMissing, sourceKey } from './missing';
import { stageSchema } from './stages';
import { shopSchema } from './testSchema';
import { bareDef, contractDef, MYSQL } from './testDefs';

const filters = [{ name: 'city', kind: 'text' as const }];

describe('findMissing', () => {
  it('finds nothing in a question the schema and the dashboard still fit', () => {
    const def: BuilderDef = {
      ...contractDef(),
      computed: [{ name: 'net', expr: '`orders`.`total`', type: 'number' }],
    };
    expect(findMissing(MYSQL, def, shopSchema(), filters)).toEqual([]);
  });

  it('marks a condition whose column left its table', () => {
    const def: BuilderDef = { ...bareDef(), conditions: [{ column: { table: 'orders', name: 'channel' }, op: 'is', values: ['web'] }] };
    expect(findMissing(MYSQL, def, shopSchema(), [])).toEqual([
      { source: { kind: 'condition', index: 0 }, what: 'column', table: 'orders', column: 'channel' },
    ]);
  });

  it('marks the base table, a join and a measure that name something gone', () => {
    const gone: BuilderDef = {
      ...bareDef('orders_old'),
      joins: [{ table: 'customers', kind: 'left', from: 'orders_old', column: 'customer_id', ref_column: 'uuid' }],
      measures: [{ fn: 'sum', column: { table: 'customers', name: 'balance' }, as: 'balance' }],
    };
    const found = findMissing(MYSQL, gone, shopSchema(), []);
    expect(found.map((m) => [sourceKey(m.source), m.what])).toEqual([
      ['table', 'table'],
      ['join:0', 'column'],
      ['measure:0', 'column'],
    ]);
  });

  it('marks a condition tied to a filter the dashboard lost or changed to another kind', () => {
    const def: BuilderDef = {
      ...bareDef(),
      conditions: [
        { column: { table: 'orders', name: 'status' }, op: 'filter', filter: 'status' },
        { column: { table: 'orders', name: 'total' }, op: 'filter', filter: 'city' },
      ],
    };
    const found = findMissing(MYSQL, def, shopSchema(), [{ name: 'city', kind: 'date' }]);
    expect(found.map((m) => [m.what, m.filter])).toEqual([
      ['filter', 'status'],
      ['filter_kind', 'city'],
    ]);
  });

  it('says nothing about a question with no table yet', () => {
    expect(findMissing(MYSQL, { ...bareDef(), table: '' }, shopSchema(), [])).toEqual([]);
  });
});

describe('findMissing where a filter has to be of the same kind as its column', () => {
  it('marks one of another kind, at any stage', () => {
    // As a question has them on MySQL, which turns a text into a number by itself, before it moves elsewhere.
    const inner: BuilderDef = {
      ...bareDef(),
      conditions: [
        { column: { table: 'orders', name: 'total' }, op: 'filter', filter: 'city' },
        { column: { table: 'orders', name: 'status' }, op: 'filter', filter: 'city' },
        { column: { table: 'orders', name: 'created_at' }, op: 'filter_range', from: 'from', to: null },
      ],
      measures: [{ fn: 'sum', column: { table: 'orders', name: 'total' }, as: 'sales' }],
    };
    const outer: BuilderDef = {
      ...bareDef('step_1'),
      source: inner,
      conditions: [{ column: { table: 'step_1', name: 'sales' }, op: 'filter', filter: 'city' }],
    };
    const all = [...filters, { name: 'from', kind: 'date' as const }];
    const found = (kind: keyof typeof DIALECTS) =>
      findMissing(DIALECTS[kind], outer, stageSchema(outer, shopSchema()), all).map((m) => [sourceKey(m.source), m.what, m.filter]);
    expect(found('mysql')).toEqual([]);
    const both = [
      ['condition:0', 'filter_kind', 'city'],
      ['table', 'filter_kind', 'city'],
    ];
    expect(found('postgres')).toEqual(both);
    expect(found('sqlite')).toEqual(both);
  });

  it('says only that a column is gone, and not that its filter is of another kind', () => {
    const def: BuilderDef = { ...bareDef(), conditions: [{ column: { table: 'orders', name: 'channel' }, op: 'filter', filter: 'city' }] };
    expect(findMissing(DIALECTS.postgres, def, shopSchema(), filters).map((m) => m.what)).toEqual(['column']);
  });
});
