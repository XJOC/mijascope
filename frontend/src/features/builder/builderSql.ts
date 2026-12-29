import type { BuilderDef } from '../../api/builder';
import { hasTable } from './defOps';
import type { Dialect } from './dialect';
import { generateSql, type SqlLine } from './generate';

/**
 * The lines of SQL a question writes. One with no table writes none, which holds the save back, and neither does one
 * of a database this person is not told of, whose card holds no SQL here.
 */
export function builderLines(d: Dialect | null, def: BuilderDef): SqlLine[] {
  return d !== null && hasTable(def) ? generateSql(d, def).lines : [];
}

export function builderSql(d: Dialect | null, def: BuilderDef): string {
  return builderLines(d, def).map((line) => line.text).join('\n');
}
