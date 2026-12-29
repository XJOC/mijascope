import type { BuilderDef, Bucket, ColumnRef, LastUnit } from '../../api/builder';
import { fill, type Dialect } from './dialect';
import { isComputedRef } from './refs';

/** Every name goes between quotes, so there is no reserved-word list in the browser. */
export function quoteName(d: Dialect, name: string): string {
  return `${d.quote}${name.replaceAll(d.quote, d.quote + d.quote)}${d.quote}`;
}

/** A text value between quotes, with each quote doubled: the same under either `NO_BACKSLASH_ESCAPES` setting. */
export function quoteText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** The expression of a computed column, as the person wrote it. */
function computedExpr(def: BuilderDef, name: string): string {
  return def.computed.find((column) => column.name === name)?.expr ?? '';
}

/** A column where a whole value is wanted: a computed column goes between parentheses. */
export function columnSql(d: Dialect, def: BuilderDef, ref: ColumnRef): string {
  if (isComputedRef(ref)) {
    return `(${computedExpr(def, ref.computed)})`;
  }
  return `${quoteName(d, ref.table)}.${quoteName(d, ref.name)}`;
}

/** A column inside an aggregate function, which already has its own parentheses. */
export function measureColumnSql(d: Dialect, def: BuilderDef, ref: ColumnRef): string {
  return isComputedRef(ref) ? computedExpr(def, ref.computed) : columnSql(d, def, ref);
}

/** The first day of the period that holds `column`, as a date (the week starts on Sunday). */
export function bucketSql(d: Dialect, bucket: Bucket, column: string): string {
  return fill(d[bucket], { x: column });
}

/** The first day of the current day, month, quarter or year, by the database's clock. */
export function periodStartSql(d: Dialect, unit: LastUnit): string {
  return unit === 'day' ? d.today : bucketSql(d, unit, d.today);
}
