import { DIALECTS, type Dialect } from './dialect';

export type ColumnKind = 'number' | 'text' | 'date' | 'other';

const kinds = (names: readonly string[], kind: ColumnKind) => names.map((name) => [name, kind] as const);

/** The names of every database together: one means the same wherever it is found, which the server's tests hold. */
const KINDS = new Map<string, ColumnKind>(
  Object.values(DIALECTS).flatMap((d) => [...kinds(d.numbers, 'number'), ...kinds(d.words, 'text'), ...kinds(d.long_texts, 'text'), ...kinds(d.dates, 'date')]),
);

/**
 * The kind a column's type name belongs to, which decides the operations a condition offers.
 * `bit`, `time`, `json`, binary and spatial types are `other`: no operation fits them honestly.
 */
export function columnKind(typeName: string): ColumnKind {
  return KINDS.get(typeName.trim().toLowerCase()) ?? 'other';
}

/** Whether such a column holds names short enough to split by before anybody asks; free text does not. */
export function isShortText(d: Dialect, typeName: string): boolean {
  return d.words.includes(typeName.trim().toLowerCase());
}

/** The end an order by such a column starts from: the largest, the newest, and names from their first letter. */
export function firstDir(kind: ColumnKind): 'asc' | 'desc' {
  return kind === 'text' ? 'asc' : 'desc';
}

/** `DECIMAL` columns hold amounts of money in this product; floats do not. */
export function isDecimal(typeName: string): boolean {
  const name = typeName.trim().toLowerCase();
  return name === 'decimal' || name === 'numeric';
}
