import type { BuilderDef } from '../../api/builder';
import type { SourceKind } from '../../api/types';
import rows from './dialects.json';

interface Units {
  day: string;
  month: string;
  quarter: string;
  year: string;
}

/**
 * What differs between databases in the SQL of a question. The rows are written once, in
 * `crates/bi-store/src/builder/dialect.rs`, where each field is described; `just dialects` prints this copy.
 */
export interface Dialect {
  quote: string;
  name_bytes: number | null;
  every: string;
  renames: boolean;
  day: string;
  week: string;
  month: string;
  quarter: string;
  year: string;
  this: Units;
  back: Units;
  next: Units;
  written_day: string;
  day_after: string;
  filter_day_after: string;
  filter_month: string;
  like: string;
  text: string;
  asc: string;
  desc: string;
  sorts_by_name: boolean;
  bins: string;
  sum: string;
  avg: string;
  min: string;
  max: string;
  stddev: string | null;
  unpaired: string | null;
  utc: boolean;
  strict: boolean;
  divide: string;
  discount: string;
  present: string;
  numbers: string[];
  words: string[];
  long_texts: string[];
  dates: string[];
}

/** A kind of database without a row here does not compile. */
export const DIALECTS: Record<SourceKind, Dialect> = rows;

/** Puts the values where their marks are, in one pass: a column may be called `{n}`. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, mark: string) => values[mark] ?? '');
}

const utf8 = new TextEncoder();

/** Whether the database keeps the whole of a name it gives back in the answer. */
export function nameFits(d: Dialect, name: string): boolean {
  return d.name_bytes === null || utf8.encode(name).length <= d.name_bytes;
}

/** Whether the database can answer all of a question, by the rules the server holds it to (`Dialect::check`). */
export function answers(d: Dialect, def: BuilderDef): boolean {
  const names = [...def.computed.map((column) => column.name), ...def.breakdowns.map((split) => split.as), ...def.measures.map((measure) => measure.as)];
  return (
    names.every((name) => nameFits(d, name)) &&
    (d.stddev !== null || def.measures.every((measure) => measure.fn !== 'stddev')) &&
    (def.source === undefined || answers(d, def.source))
  );
}
