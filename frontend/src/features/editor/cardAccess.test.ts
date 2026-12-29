import { expect, test } from 'vitest';

import type { BuilderDef } from '../../api/builder';
import type { SourceKind, WorkspaceDatabase } from '../../api/types';
import { bareDef, contractDef } from '../builder/testDefs';
import { cardAccess, cardDatabases, draftDatabases } from './cardAccess';
import { startingDatabase } from './startingDatabase';
import { emptyWidget, type WidgetForm } from './widgetInput';

const selected: WorkspaceDatabase = { id: 1, name: 'A', kind: 'mysql', is_active: true, field_scope: 'selected', builder_only: true };
const full: WorkspaceDatabase = { id: 2, name: 'B', kind: 'mysql', is_active: true, field_scope: 'all', builder_only: false };

test('a remembered source and a table link cannot reselect a browse-only database', () => {
  const choices = cardDatabases([selected, full]);
  expect(choices).toEqual([full]);
  expect(choices.find((db) => db.id === selected.id)).toBeUndefined();
  expect(startingDatabase(choices, selected.id)).toBe(full.id);
  expect(startingDatabase(cardDatabases([selected]), selected.id)).toBeNull();
});

test('a saved definition cannot grant query access on a selected source', () => {
  const databases = [selected, full];
  expect(cardAccess(false, { project_id: selected.id, builder: bareDef() }, databases)).toBe('looks');
  expect(cardAccess(false, { project_id: selected.id, builder: null }, databases)).toBe('looks');
  expect(cardAccess(false, { project_id: full.id, builder: null }, databases)).toBe('uses');
});

test('full scope builds on every kind of database, and writes SQL only where it is granted', () => {
  const builder = { ...full, builder_only: true };
  const legacy: WorkspaceDatabase = { id: 3, name: 'C', kind: 'sqlite', is_active: true };
  const other: WorkspaceDatabase = { ...builder, id: 4, kind: 'postgres' };
  expect(cardDatabases([selected, builder, legacy, other])).toEqual([builder, legacy, other]);
  expect(cardAccess(false, { project_id: builder.id, builder: bareDef() }, [builder])).toBe('uses');
  expect(cardAccess(false, { project_id: builder.id, builder: null }, [builder])).toBe('looks');
});

const at = (id: number, kind: SourceKind, builder_only = false): WorkspaceDatabase => ({ id, name: String(id), kind, is_active: true, builder_only });
const SHOPS = [at(1, 'mysql'), at(2, 'mysql', true), at(3, 'postgres'), at(4, 'sqlite', true)];

/** Where a draft that stands on the first database may go. */
function goes(builder: BuilderDef | null, over: Partial<WidgetForm> = {}): number[] {
  return draftDatabases({ ...emptyWidget(1, builder), ...over }, builder !== null, SHOPS).map((db) => db.id);
}

test('a plain question moves to any kind of database that answers all of it', () => {
  const count: BuilderDef = { ...bareDef(), measures: [{ fn: 'count', as: 'orders' }] };
  expect(goes(count)).toEqual([1, 2, 3, 4]);
  const total = { table: 'orders', name: 'total' };
  expect(goes({ ...bareDef(), measures: [{ fn: 'stddev', column: total, as: 'spread' }] })).toEqual([1, 2, 3]);
  // PostgreSQL would cut a name this long, and an Arabic letter takes two bytes.
  expect(goes({ ...bareDef(), measures: [{ fn: 'count', as: 'م'.repeat(32) }] })).toEqual([1, 2, 4]);
});

test('SQL somebody wrote stays on the kind it was written for, and off a database they only build on', () => {
  expect(goes(null, { sql_query: 'SELECT 1' })).toEqual([1, 3]);
  expect(goes(contractDef())).toEqual([1]);
  expect(goes({ ...bareDef('result'), source: contractDef() })).toEqual([1]);
  expect(goes(bareDef(), { rows_sql: 'SELECT 1' })).toEqual([1]);
});

test('a summary the server writes stays on its kind of database', () => {
  const visual_config = { x: 'city', y: ['orders'], money: [], pivot_levels: { children: ['branch'], measures: [] } };
  expect(goes(bareDef(), { chart_type: 'pivot', visual_config })).toEqual([1, 2]);
});
