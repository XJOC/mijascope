import { COMPARISONS } from '../../api/builder';
import type { BuilderBreakdown, BuilderDef, BuilderMeasure, BuilderSort, ColumnRef } from '../../api/builder';
import { conditionParts } from './conditionSql';
import { addsUp, groupDir } from './defOps';
import { fill, type Dialect } from './dialect';
import { isComputedRef, isResultRef, ownName, sameRef } from './refs';
import { bucketSql, columnSql, measureColumnSql, quoteName } from './sqlText';

/** The choice in the question that wrote a line of SQL, so the editor can light the two together. */
export type SqlSource =
  | { kind: 'table' }
  | { kind: 'join'; index: number }
  | { kind: 'condition'; index: number }
  | { kind: 'breakdown'; index: number }
  | { kind: 'measure'; index: number }
  | { kind: 'column'; index: number }
  | { kind: 'sort'; index: number }
  | { kind: 'limit' };

export interface SqlLine {
  text: string;
  /** null for a line no choice wrote, such as `WHERE 1 = 1`. */
  source: SqlSource | null;
}

export interface GeneratedSql {
  /** The lines joined by a line break, with no `;` at the end. */
  sql: string;
  /** One entry per line of `sql`, in order. */
  lines: SqlLine[];
}

interface Item {
  text: string;
  source: SqlSource;
}

/** A list of items under a keyword, one per line, the later ones aligned under the first. */
function listLines(keyword: string, items: Item[]): SqlLine[] {
  const indent = ' '.repeat(keyword.length + 1);
  return items.map((item, position) => {
    const comma = position + 1 < items.length ? ',' : '';
    const lead = position === 0 ? `${keyword} ` : indent;
    return { text: `${lead}${item.text}${comma}`, source: item.source };
  });
}

function breakdownSql(d: Dialect, def: BuilderDef, breakdown: BuilderBreakdown): string {
  const column = columnSql(d, def, breakdown.column);
  if (def.bin_width) return fill(d.bins, { x: column, w: String(def.bin_width) });
  return breakdown.bucket === null ? column : bucketSql(d, breakdown.bucket, column);
}

function measureSql(d: Dialect, def: BuilderDef, measure: BuilderMeasure): string {
  const group = def.breakdowns[0];
  const value = aggregateSql(d, def, measure);
  if (def.running && group && addsUp(measure)) {
    return `SUM(${value}) OVER (ORDER BY ${breakdownSql(d, def, group)} ${d[groupDir(def, group)]} ROWS UNBOUNDED PRECEDING)`;
  }
  return value;
}

function aggregateSql(d: Dialect, def: BuilderDef, measure: BuilderMeasure): string {
  if (measure.fn === 'count') {
    return 'COUNT(*)';
  }
  const column = measureColumnSql(d, def, measure.column);
  if (measure.fn === 'distinct') return `COUNT(DISTINCT ${column})`;
  // Where the database has no such function its plain name stays, so that a text sent anyway is refused.
  return fill(d[measure.fn] ?? 'STDDEV({x})', { x: column });
}

function rowItems(d: Dialect, def: BuilderDef): Item[] {
  const joined = def.joins.length > 0;
  if (def.columns.length === 0) {
    return [{ text: fill(joined ? '{x}.*' : d.every, { x: quoteName(d, def.table) }), source: { kind: 'table' } }];
  }
  // Two columns of one name cannot both be given it.
  const only = (name: string) => def.columns.filter((other) => ownName(other) === name).length === 1;
  return def.columns.map((ref, index) => {
    const name = ownName(ref);
    const named = isComputedRef(ref) || (d.renames && joined && only(name));
    return { text: `${columnSql(d, def, ref)}${named ? ` AS ${quoteName(d, name)}` : ''}`, source: { kind: 'column', index } };
  });
}

function selectItems(d: Dialect, def: BuilderDef): Item[] {
  if (def.breakdowns.length + def.measures.length === 0) {
    return rowItems(d, def);
  }
  return [
    ...def.breakdowns.map((b, index): Item => ({
      text: `${breakdownSql(d, def, b)} AS ${quoteName(d, b.as)}`,
      source: { kind: 'breakdown', index },
    })),
    ...def.measures.map((m, index): Item => ({
      text: `${measureSql(d, def, m)} AS ${quoteName(d, m.as)}`,
      source: { kind: 'measure', index },
    })),
  ];
}

function joinLines(d: Dialect, def: BuilderDef): SqlLine[] {
  return def.joins.map((join, index) => {
    const kind = join.kind === 'right_outer' ? 'RIGHT OUTER' : join.kind.toUpperCase();
    const on = [join, ...(join.and ?? [])]
      .map((pair) => {
        const left = `${quoteName(d, join.from)}.${quoteName(d, pair.column)}`;
        const right = `${quoteName(d, join.table)}.${quoteName(d, pair.ref_column)}`;
        return !pair.comparison || pair.comparison === 'eq' ? `${right} = ${left}` : `${left} ${COMPARISONS[pair.comparison]} ${right}`;
      })
      .join(' AND ');
    return { text: `${kind} JOIN ${quoteName(d, join.table)} ON ${on}`, source: { kind: 'join', index } };
  });
}

/** Fixed conditions first, in order, then the blocks that wait for a filter value. */
function whereLines(d: Dialect, def: BuilderDef): SqlLine[] {
  const fixed: Item[] = [];
  const optional: Item[] = [];
  def.conditions.forEach((condition, index) => {
    const parts = conditionParts(d, def, condition);
    const source: SqlSource = { kind: 'condition', index };
    if (def.any_of && parts.fixed.length) fixed.push({ text: `(${parts.fixed.join(' AND ')})`, source });
    else fixed.push(...parts.fixed.map((text) => ({ text, source })));
    optional.push(...parts.optional.map((text) => ({ text, source })));
  });
  if (def.any_of && fixed[0]) {
    const source = fixed[0].source;
    const group = fixed.splice(0, def.any_of);
    fixed.unshift({ text: `(${group.map((item) => item.text).join(' OR ')})`, source });
  }
  if (fixed.length + optional.length === 0) {
    return [];
  }
  // A block starts with AND, so it needs a condition before it.
  const lines: SqlLine[] =
    fixed.length > 0
      ? fixed.map((item, position) => ({ text: `${position === 0 ? 'WHERE' : '  AND'} ${item.text}`, source: item.source }))
      : [{ text: 'WHERE 1 = 1', source: null }];
  return [...lines, ...optional.map((item): SqlLine => ({ text: `  ${item.text}`, source: item.source }))];
}

/** Whether the answer has this column under its own name, and no other by it, not even in other capitals. */
function isInAnswer(def: BuilderDef, ref: ColumnRef): boolean {
  if (def.columns.length === 0) return !isComputedRef(ref) && ref.table === def.table;
  const name = ownName(ref).toLowerCase();
  const same = def.columns.filter((other) => ownName(other).toLowerCase() === name);
  return same.length === 1 && same.every((other) => sameRef(other, ref));
}

function sortTarget(d: Dialect, def: BuilderDef, by: BuilderSort['by']): string {
  if (isResultRef(by)) return quoteName(d, by.result);
  return d.sorts_by_name && isInAnswer(def, by) ? quoteName(d, ownName(by)) : columnSql(d, def, by);
}

function orderItems(d: Dialect, def: BuilderDef): Item[] {
  return def.sort.map((sort, index) => {
    const target = sortTarget(d, def, sort.by);
    return { text: `${target} ${sort.dir === 'desc' ? d.desc : d.asc}`, source: { kind: 'sort', index } };
  });
}

function sourceLines(d: Dialect, def: BuilderDef): SqlLine[] {
  const table = quoteName(d, def.table);
  const source = { kind: 'table' } as const;
  if (!def.source) return [{ text: `FROM ${table}`, source }];
  return [
    { text: 'FROM (', source },
    ...clauses(d, def.source).map(({ text }) => ({ text: `  ${text}`, source })),
    { text: `) AS ${table}`, source },
  ];
}

function clauses(d: Dialect, def: BuilderDef): SqlLine[] {
  const groups = def.breakdowns.map((b, index): Item => ({ text: breakdownSql(d, def, b), source: { kind: 'breakdown', index } }));
  const lines: SqlLine[] = [
    ...listLines('SELECT', selectItems(d, def)),
    ...sourceLines(d, def),
    ...joinLines(d, def),
    ...whereLines(d, def),
    ...listLines('GROUP BY', groups),
    ...listLines('ORDER BY', orderItems(d, def)),
  ];
  if (def.limit !== null) {
    lines.push({ text: `LIMIT ${String(def.limit)}`, source: { kind: 'limit' } });
  }
  return lines;
}

/** Whether a stage of the question keeps the rows that a join has no pair for. */
function keepsUnpaired(def: BuilderDef): boolean {
  return def.joins.some((join) => join.kind !== 'inner') || (def.source !== undefined && keepsUnpaired(def.source));
}

/** SQL from a question, one clause per line in a fixed order (PROJECT_PLAN section 8), as the database `d` reads it. */
export function generateSql(d: Dialect, def: BuilderDef): GeneratedSql {
  const lines = clauses(d, def);
  // Said once, of the whole query, whichever stage has the join.
  if (d.unpaired !== null && keepsUnpaired(def)) lines.push({ text: d.unpaired, source: null });
  return { sql: lines.map((line) => line.text).join('\n'), lines };
}
