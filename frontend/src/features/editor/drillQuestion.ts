import type { Bucket, BuilderBreakdown, BuilderCondition, BuilderDef, ColumnRef } from '../../api/builder';
import type { Schema } from '../../api/types';
import { columnInfo } from '../builder/columnInfo';
import { addsUp, groupDir, hasSummary, saveBreakdown, saveMeasure, uniqueName } from '../builder/defOps';
import { rowsOf } from '../builder/starters';
import { validateBuilderDef } from '../builder/validate';

/** The last day of the period that starts on this one. */
function endOfBucket(value: string, bucket: Bucket): string | null {
  const end = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(end.valueOf())) return null;
  if (bucket === 'day') return value;
  if (bucket === 'week') end.setUTCDate(end.getUTCDate() + 7);
  else end.setUTCMonth(end.getUTCMonth() + (bucket === 'year' ? 12 : bucket === 'quarter' ? 3 : 1));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}

function shiftDay(value: string, days: number) {
  const date = new Date(value + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return Number.isFinite(date.valueOf()) ? date.toISOString().slice(0, 10) : '';
}

/** What a mark counts: its own group, or with it all that come before it as a running total goes up or down. */
export type Reach = 'own' | 'asc' | 'desc';

/**
 * Null where some of the columns drawn add up and some do not. A mark says where it stands and not which of them it
 * is of, so its rows could be those of another.
 */
export function reachOf(def: BuilderDef, drawn: readonly string[]): Reach | null {
  const [group] = def.breakdowns;
  const totals = def.running ? def.measures.filter(addsUp).map(({ as }) => as) : [];
  const adds = new Set(drawn.map((name) => totals.includes(name)));
  if (!group || adds.size !== 1) return null;
  return adds.has(true) ? groupDir(def, group) : 'own';
}

/** Where the group of a mark ends: on the last day of its period, or short of this figure for a band. */
export function groupEnd({ breakdowns: [group], bin_width: width }: BuilderDef, value: string): string {
  if (width) return String(Number(value) + width);
  return (group?.bucket ? endOfBucket(value.slice(0, 10), group.bucket) : null) ?? value;
}

function conditions(def: BuilderDef, schema: Schema, group: BuilderBreakdown, value: string, reach: Reach): BuilderCondition[] {
  const { column, bucket } = group;
  const kind = columnInfo(def, schema, column)?.kind;
  if (kind === 'date') {
    // Split by the time itself, a mark is of one moment, and a condition names no less than a day.
    if (bucket === null && value.length > 10) return [];
    const start = value.slice(0, 10);
    const end = bucket ? endOfBucket(start, bucket) : start;
    if (!end) return [];
    if (reach === 'asc') return [{ column, op: 'before', values: [shiftDay(end, 1)] }];
    if (reach === 'desc') return [{ column, op: 'after', values: [shiftDay(start, -1)] }];
    return start === end ? [{ column, op: 'on', values: [start] }] : [{ column, op: 'between', values: [start, end] }];
  }
  if (kind === 'number' && def.bin_width) {
    const low = Number(value);
    const high = low + def.bin_width;
    if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high)) return [];
    const from: BuilderCondition = { column, op: 'gte', values: [String(low)] };
    const to: BuilderCondition = { column, op: 'lt', values: [String(high)] };
    return reach === 'own' ? [from, to] : [reach === 'asc' ? to : from];
  }
  // Which words come before others is for the database to say, so a total along them has no rows to point at.
  if (reach !== 'own') return kind === 'number' ? [{ column, op: reach === 'asc' ? 'lte' : 'gte', values: [value] }] : [];
  if (kind === 'text' || kind === 'number') return [{ column, op: kind === 'number' ? 'eq' : 'is', values: [value] }];
  return [];
}

/**
 * The question's conditions and the mark's, which always applies. A total going up starts from the rows with no
 * value, and every point of it counts them, so there they come along: before the point, or with no value at all.
 * That is a choice of two, and a question holds one, so where it has its own the point opens nothing.
 */
function narrowed(def: BuilderDef, { column }: BuilderBreakdown, selected: BuilderCondition[], reach: Reach): Pick<BuilderDef, 'conditions' | 'any_of'> | null {
  if (reach !== 'asc') return { conditions: [...def.conditions, ...selected] };
  return def.any_of ? null : { conditions: [...selected, { column, op: 'null' }, ...def.conditions], any_of: 2 };
}

/** The rows a mark was made of, in the order a question opens a table in: a subtotal's own says nothing about them. */
export function drillQuestion(def: BuilderDef, schema: Schema, name: string, value: string, reach: Reach): BuilderDef | null {
  const [group] = def.breakdowns;
  if (def.breakdowns.length !== 1 || group?.as !== name) return null;
  const selected = conditions(def, schema, group, value, reach);
  const kept = selected.length ? narrowed(def, group, selected, reach) : null;
  if (!kept) return null;
  const detail: BuilderDef = { ...def, ...kept, measures: [], breakdowns: [], sort: rowsOf(def.table, schema).sort, limit: null };
  delete detail.running;
  delete detail.bin_width;
  return validateBuilderDef(detail).length ? null : detail;
}

/** The column behind a name over plain rows. A name two columns share points at neither. */
export function rowColumn(def: BuilderDef, schema: Schema, name: string): ColumnRef | null {
  if (hasSummary(def)) return null;
  const selected = def.columns.filter((ref) => ('computed' in ref ? ref.computed : ref.name) === name);
  const ref = def.columns.length ? selected[0] : { table: def.table, name };
  return !ref || selected.length > 1 || columnInfo(def, schema, ref) === null ? null : ref;
}

export function textColumn(def: BuilderDef, schema: Schema, name: string): ColumnRef | null {
  const ref = rowColumn(def, schema, name);
  return ref !== null && columnInfo(def, schema, ref)?.kind === 'text' ? ref : null;
}

export function cellChoices(def: BuilderDef, column: ColumnRef, raw: string) {
  // It narrows what is shown, so it applies beside a choice of conditions and is never one more of them.
  const filter: BuilderDef = { ...def, conditions: [...def.conditions, { column, op: 'is', values: [raw] }] };
  const as = uniqueName('row_count', ['computed' in column ? column.computed : column.name]);
  const count = saveMeasure(def, null, { fn: 'count', as });
  const group = saveBreakdown(count, null, { column, bucket: null, as: 'computed' in column ? column.computed : column.name });
  return {
    filter: validateBuilderDef(filter).length ? null : filter,
    group: validateBuilderDef(group).length ? null : group,
  };
}
