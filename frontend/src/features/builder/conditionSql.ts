import type { BuilderCondition, BuilderDef, LastCondition } from '../../api/builder';
import { fill, type Dialect } from './dialect';
import { columnSql, quoteText } from './sqlText';
import { isDateText, nextDay } from './validateText';

/** One condition as SQL: the parts that always apply, and the parts that apply only when a filter has a value. */
export interface ConditionParts {
  fixed: string[];
  /** Each already wrapped as `[[AND …]]`. */
  optional: string[];
}

const fixed = (...parts: string[]): ConditionParts => ({ fixed: parts, optional: [] });
const optional = (...parts: string[]): ConditionParts => ({ fixed: [], optional: parts.map((p) => `[[AND ${p}]]`) });

function listSql(column: string, values: string[], negate: boolean): string {
  if (values.length === 1) {
    return `${column} ${negate ? '<>' : '='} ${values[0] ?? ''}`;
  }
  return `${column} ${negate ? 'NOT IN' : 'IN'} (${values.join(', ')})`;
}

/** `is_not` and `ne` keep the rows where the column is NULL, as Metabase does. */
function listCondition(column: string, values: string[], negate: boolean): ConditionParts {
  const text = listSql(column, values, negate);
  return fixed(negate ? `(${text} OR ${column} IS NULL)` : text);
}

function lastCondition(d: Dialect, column: string, condition: LastCondition): ConditionParts {
  const { unit, count } = condition;
  const start = d.this[unit];
  const earlier = (periods: number) => fill(d.back[unit], { x: start, n: String(periods), n3: String(periods * 3) });
  if (!condition.current) {
    return fixed(`${column} >= ${earlier(count)}`, `${column} < ${start}`);
  }
  // The running period is the first of the `count`, so only count - 1 earlier ones come before it.
  const from = count === 1 ? start : earlier(count - 1);
  return fixed(`${column} >= ${from}`, `${column} < ${fill(d.next[unit], { x: start })}`);
}

function writtenDay(d: Dialect, day: string): string {
  return fill(d.written_day, { x: quoteText(day) });
}

function dayAfter(d: Dialect, day: string): string {
  return fill(d.day_after, { x: quoteText(day), next: quoteText(nextDay(day)) });
}

function betweenCondition(d: Dialect, column: string, values: string[]): ConditionParts {
  const [first = '', second = ''] = values;
  // The format tells a range of days from a range of numbers: the definition carries no column type.
  if (isDateText(first)) {
    return fixed(`${column} >= ${writtenDay(d, first)}`, `${column} < ${dayAfter(d, second)}`);
  }
  return fixed(`${column} BETWEEN ${first} AND ${second}`);
}

function filterCondition(d: Dialect, column: string, condition: BuilderCondition): ConditionParts {
  if (condition.op === 'filter') {
    return optional(`${column} IN ({{${condition.filter}}})`);
  }
  if (condition.op === 'filter_month') {
    const start = fill(d.filter_month, { x: `{{${condition.filter}}}` });
    return optional(`${column} >= ${start} AND ${column} < ${fill(d.next.month, { x: start })}`);
  }
  if (condition.op !== 'filter_range') {
    return fixed();
  }
  const parts: string[] = [];
  if (condition.from !== undefined && condition.from !== null) {
    parts.push(`${column} >= {{${condition.from}}}`);
  }
  if (condition.to !== undefined && condition.to !== null) {
    parts.push(`${column} < ${fill(d.filter_day_after, { x: `{{${condition.to}}}` })}`);
  }
  return optional(...parts);
}

function dayCondition(d: Dialect, column: string, condition: BuilderCondition & { values: string[] }): ConditionParts {
  const day = condition.values[0] ?? '';
  switch (condition.op) {
    case 'on':
      return fixed(`${column} >= ${writtenDay(d, day)}`, `${column} < ${dayAfter(d, day)}`);
    case 'before':
      return fixed(`${column} < ${writtenDay(d, day)}`);
    default:
      return fixed(`${column} >= ${dayAfter(d, day)}`);
  }
}

const COMPARISONS = { gt: '>', gte: '>=', lt: '<', lte: '<=' } as const;

export function conditionParts(d: Dialect, def: BuilderDef, condition: BuilderCondition): ConditionParts {
  const column = columnSql(d, def, condition.column);
  const like = (pattern: string) => fixed(fill(d.like, { x: column, p: quoteText(pattern) }));
  const text = () => fill(d.text, { x: column });
  switch (condition.op) {
    case 'is':
    case 'is_not':
      return listCondition(column, condition.values.map(quoteText), condition.op === 'is_not');
    case 'eq':
    case 'ne':
      return listCondition(column, condition.values, condition.op === 'ne');
    case 'contains':
      return like(`%${condition.values[0] ?? ''}%`);
    case 'starts_with':
      return like(`${condition.values[0] ?? ''}%`);
    case 'empty':
      return fixed(`(${column} IS NULL OR ${text()} = '')`);
    case 'not_empty':
      return fixed(`(${column} IS NOT NULL AND ${text()} <> '')`);
    case 'null':
      return fixed(`${column} IS NULL`);
    case 'not_null':
      return fixed(`${column} IS NOT NULL`);
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      return fixed(`${column} ${COMPARISONS[condition.op]} ${condition.values[0] ?? ''}`);
    case 'between':
      return betweenCondition(d, column, condition.values);
    case 'on':
    case 'before':
    case 'after':
      return dayCondition(d, column, condition);
    case 'last':
      return lastCondition(d, column, condition);
    default:
      return filterCondition(d, column, condition);
  }
}
