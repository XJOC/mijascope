import type { Bucket, BuilderBreakdown, BuilderMeasure, ColumnRef } from '../../api/builder';
import { uniqueName } from './defOps';
import { DIALECTS, nameFits, type Dialect } from './dialect';
import { MEASURE_FNS } from './fnWords';
import { isComputedRef } from './refs';

/** The periods a date is read by, the shortest first. */
export const BUCKETS: readonly Bucket[] = ['day', 'week', 'month', 'quarter', 'year'];

function columnName(ref: ColumnRef): string {
  return isComputedRef(ref) ? ref.computed : ref.name;
}

/** As much of a name as the database keeps, less the room for a number that tells it from another. */
function fitted(d: Dialect, name: string): string {
  const letters = Array.from(name).slice(0, 56);
  while (!nameFits(d, `${letters.join('')}_999999`)) letters.pop();
  return letters.join('');
}

/** The name a measure gets in the result until the person renames it: `count`, `sum_total`. English snake case. */
export function defaultMeasureName(d: Dialect, measure: Pick<BuilderMeasure, 'fn'> & { column?: ColumnRef }, taken: readonly string[]): string {
  const base = measure.fn === 'count' || measure.column === undefined ? 'count' : `${measure.fn}_${columnName(measure.column)}`;
  return uniqueName(fitted(d, base), taken);
}

/** A breakdown by a date is named by its period (`month`), any other by its column. */
export function defaultBreakdownName(d: Dialect, breakdown: Pick<BuilderBreakdown, 'column' | 'bucket'>, taken: readonly string[]): string {
  return uniqueName(fitted(d, breakdown.bucket ?? columnName(breakdown.column)), taken);
}

/** Every name a choice may have been given here, on whichever database it was made. */
function ownNames(choice: BuilderMeasure | BuilderBreakdown): string[] {
  const names = 'bucket' in choice
    ? [columnName(choice.column), ...BUCKETS]
    : ['count', ...(choice.fn === 'count' ? [] : MEASURE_FNS.map((fn) => `${fn}_${columnName(choice.column)}`))];
  return names.flatMap((name) => Object.values(DIALECTS).map((d) => fitted(d, name)));
}

/**
 * Whether somebody wrote the name of a choice, in place of the one it is given here. The name of another function or
 * period is not theirs either: a saved question keeps its names when its choices change.
 */
export function isWritten(choice: BuilderMeasure | BuilderBreakdown): boolean {
  return !ownNames(choice).some((root) => choice.as === root || (choice.as.startsWith(`${root}_`) && /^\d+$/.test(choice.as.slice(root.length + 1))));
}

/**
 * What a choice is saved under: what somebody typed, or else the name that goes with it. The names a saved question
 * opened with stay while its choices change, since alerts and links outside it may go by them.
 */
export function nameToSave(typed: string, initial: BuilderMeasure | BuilderBreakdown, byDefault: string, kept: readonly string[] = []): string {
  if (typed !== '') return typed;
  return kept.includes(initial.as) && !isWritten(initial) ? initial.as : byDefault;
}
