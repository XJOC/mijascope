import type { BoardLink, Cell, DashboardFilter, FilterValues, QueryResult, RowsBy } from '../../api/types';
import { sentText } from './valueList';

/** Each action is independent. All three use the original category value. */
export interface MarkTarget {
  /** The card's category column the value belongs to. */
  column: string;
  /** What the column's filter is given. */
  value: string;
  /** The cell of a yes or no, which its card shows as a word and a filter may be given as a digit. */
  yes?: boolean;
  /** The dashboard filter with the column's name, when it accepts the value. */
  filter: DashboardFilter | null;
  /** The card has a rows source and the value can be sent to the rows route. */
  rows: boolean;
  link?: BoardLink;
  /** The series' own value on a chart split by a second column. Absent where the series stands for no one value. */
  split?: Pick<MarkTarget, 'column' | 'value' | 'yes' | 'filter'>;
}

/** `split` filters the dashboard by the series' value, `filter` by the category's. */
export type DrillAction = 'filter' | 'split' | 'rows' | 'board';

// The rows route's bounds on `by` (PROJECT_PLAN section 8): a longer value or name is refused there.
const MAX_ROWS_COLUMN = 64;
const MAX_ROWS_VALUE = 1000;

/** Where a click happened, and whether a finger made it. */
export interface Point {
  x: number;
  y: number;
  touch: boolean;
}

/** `{name}` placeholders of a message filled in; a value is never read as a pattern. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/** Whether the rows route can take this column and value: sent as text, so only their length and the name's characters matter. */
export function canSendRows(column: string, value: string): boolean {
  const name = [...column];
  const plain = name.every((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code >= 0x20 && code !== 0x7f;
  });
  return name.length > 0 && name.length <= MAX_ROWS_COLUMN && plain && [...value].length <= MAX_ROWS_VALUE;
}

/**
 * What a filter is given for a yes or no. A fixed list is what its author's query
 * compares with, in words or in digits; without one the cards' database decides
 * (`numeric_bool`): to a number the word `true` is 0, the rows of the other mark.
 */
export function yesText(yes: boolean, filter: DashboardFilter | undefined, numericBool: boolean): string {
  const [word, digit] = [String(yes), sentText(yes)];
  const listed = filter?.allowed_values.find((allowed) => allowed === word || allowed === digit);
  return listed ?? (numericBool ? digit : word);
}

/** A destination can accept a category even if the source has no such filter. */
export function drillTarget(
  column: string | null,
  value: Cell,
  filters: readonly DashboardFilter[],
  rows = false,
  link?: BoardLink,
  numericBool = false,
): MarkTarget | null {
  if (column === null || value === null) {
    return null;
  }
  const shown = String(value);
  if (shown.trim() === '') {
    return null;
  }
  const found = filters.find((one) => one.name === column);
  const yes = typeof value === 'boolean' ? value : undefined;
  const text = yes === undefined ? shown : yesText(yes, found, numericBool);
  const filter = found !== undefined && (found.allowed_values.length === 0 || found.allowed_values.includes(text)) ? found : null;
  const sendable = (rows || link?.column === column) && canSendRows(column, shown);
  const canRows = rows && sendable;
  const mark = { column, value: text, yes, filter, rows: canRows };
  if (link?.column === column && column.trim() && sendable) {
    return { ...mark, link };
  }
  return filter === null && !canRows ? null : mark;
}

/** The mark's value in the words of its card. */
export function shownValue({ value, yes }: Pick<MarkTarget, 'value' | 'yes'>): string {
  return yes === undefined ? value : String(yes);
}

/** The mark as its card shows it, which is what the rows route compares a cell with. */
export function rowsBy({ split, ...axis }: MarkTarget): RowsBy & { split?: RowsBy } {
  const by = { column: axis.column, value: shownValue(axis) };
  return split === undefined ? by : { ...by, split: { column: split.column, value: shownValue(split) } };
}

export function actionsOf(target: MarkTarget): DrillAction[] {
  const actions: DrillAction[] = [];
  if (target.filter !== null) actions.push('filter');
  if (target.split?.filter) actions.push('split');
  if (target.rows) actions.push('rows');
  if (target.link) actions.push('board');
  return actions;
}

/**
 * A board jump always needs a preview, even if it's the only action. So does a
 * filter by the series: the menu says which of the thin parts was hit.
 */
export function opensMenu(target: MarkTarget, touch = false): boolean {
  return touch || target.link !== undefined || Boolean(target.split?.filter) || (target.filter !== null && target.rows);
}

/** The mark as its series' value alone, for the filter of the second column. */
export function seriesTarget({ split }: MarkTarget): MarkTarget | null {
  return split === undefined ? null : { ...split, rows: false };
}

/** What the series of a split chart stand for, one cell per series. */
export interface SeriesCells {
  column: string;
  cells: readonly Cell[];
}

/**
 * The rows of a split mark need both of its values: with one of them they would
 * be another mark's rows too, under this mark's figure.
 */
function splitMark(axis: MarkTarget | null, series: MarkTarget | null, rows: boolean): MarkTarget | null {
  if (axis === null) {
    return null;
  }
  const target: MarkTarget = { ...axis, rows: rows && axis.rows && series?.rows === true };
  if (series !== null) {
    const { column, value, yes, filter } = series;
    target.split = { column, value, yes, filter };
  }
  return actionsOf(target).length === 0 ? null : target;
}

/** One target per label and series of a split chart, the series of a label together; empty when no mark can do anything. */
export function splitTargets(
  result: QueryResult,
  column: string | null,
  series: SeriesCells,
  filters: readonly DashboardFilter[],
  rows: boolean,
  link?: BoardLink,
  numericBool = false,
): (MarkTarget | null)[] {
  const named = filters.some(({ name }) => name === column || name === series.column);
  if (column === null || !(rows || named || link?.column === column)) {
    return [];
  }
  const index = result.columns.indexOf(column);
  // Asked as if rows could open, so each side says whether its value can be sent.
  const parts = series.cells.map((cell) => drillTarget(series.column, cell, filters, true, undefined, numericBool));
  return result.rows.flatMap((row) => {
    const axis = drillTarget(column, row[index] ?? null, filters, true, link, numericBool);
    return parts.map((part) => splitMark(axis, part, rows));
  });
}

/**
 * One target per row of `column`, or none at all when the card can do nothing
 * with its marks, so a card that cannot do anything does no per-row work. A
 * pie's folded slice is `folded` (the number of real rows before it): a total
 * of many values is no value.
 */
export function columnTargets(
  result: QueryResult,
  column: string | null,
  filters: readonly DashboardFilter[],
  folded?: number,
  rows = false,
  link?: BoardLink,
  numericBool = false,
): (MarkTarget | null)[] {
  const index = column === null ? -1 : result.columns.indexOf(column);
  const board = link?.column === column && index === result.columns.lastIndexOf(column) ? link : undefined;
  if (index < 0 || !(rows || board || filters.some((filter) => filter.name === column))) {
    return [];
  }
  const targets = result.rows.map((row) => drillTarget(column, row[index] ?? null, filters, rows, board, numericBool));
  return folded === undefined ? targets : [...targets.slice(0, folded), null];
}

/** Whether the filter holds exactly this one value: a second click then clears it. */
export function isChosen(target: MarkTarget, applied: FilterValues): boolean {
  if (target.filter === null) {
    return false;
  }
  const list = applied[target.filter.name] ?? [];
  return list.length === 1 && list[0] === target.value;
}

/** Whether the value is among the filter's values: the mark stays lit even beside others. */
export function isLit(target: MarkTarget, applied: FilterValues): boolean {
  return target.filter !== null && (applied[target.filter.name] ?? []).includes(target.value);
}

/** The values after a click: the mark's value replaces the filter's, or clears it when it was the only one. */
export function valuesAfterClick(target: MarkTarget, applied: FilterValues): FilterValues {
  if (target.filter === null) {
    return applied;
  }
  return { ...applied, [target.filter.name]: isChosen(target, applied) ? [] : [target.value] };
}

function numberField(event: Event, key: 'clientX' | 'clientY' | 'detail'): number | null {
  const value: unknown = Reflect.get(event, key);
  return typeof value === 'number' ? value : null;
}

/**
 * Where a click was and whether it was a touch. A keyboard click (no pointer
 * position) lands at the middle of `anchor`. Browsers that send a plain mouse
 * event for a tap are told apart by the screen's pointer.
 */
export function pointOf(event: Event | null, anchor: Element | null): Point {
  const keyboard = event !== null && (event.type === 'keydown' || (numberField(event, 'detail') === 0 && numberField(event, 'clientX') === 0));
  const box = anchor?.getBoundingClientRect();
  const x = event === null || keyboard ? null : numberField(event, 'clientX');
  const y = event === null || keyboard ? null : numberField(event, 'clientY');
  const kind: unknown = event === null ? undefined : Reflect.get(event, 'pointerType');
  const coarse = kind === undefined && !keyboard && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return {
    x: x ?? (box === undefined ? 0 : box.left + box.width / 2),
    y: y ?? (box === undefined ? 0 : box.top + box.height / 2),
    touch: kind === 'touch' || coarse,
  };
}

/** The index a key moves to inside a row of `count` marks, or null when the key moves nothing. */
export function stepIndex(key: string, current: number, count: number, axis: 'x' | 'y'): number | null {
  const forward = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
  const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
  if (count === 0) {
    return null;
  }
  switch (key) {
    case forward:
      return Math.min(current + 1, count - 1);
    case back:
      return Math.max(current - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

const MARK = '[data-mark]';

function cellOf(row: Element | null, column: number | undefined): HTMLElement | null {
  const found = column === undefined ? null : row?.querySelectorAll('td')[column]?.querySelector(MARK);
  return found instanceof HTMLElement ? found : null;
}

/** The mark in the same column of the nearest row up or down that has one: rows scroll out of a table's window. */
function markInColumn(from: HTMLElement, step: 'nextElementSibling' | 'previousElementSibling'): HTMLElement | null {
  const column = from.closest('td')?.cellIndex;
  for (let row = from.closest('tr')?.[step] ?? null; row !== null; row = row[step]) {
    const found = cellOf(row, column);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** The neighbouring mark of a table cell's button, by the arrow keys; a row's end stops. */
export function tableStep(key: string, from: HTMLElement): HTMLElement | null {
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    return markInColumn(from, key === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling');
  }
  const row = from.closest('tr');
  const marks = row === null ? [] : [...row.querySelectorAll<HTMLElement>(MARK)];
  const rtl = row !== null && getComputedStyle(row).direction === 'rtl';
  const delta = (key === 'ArrowRight') !== rtl ? 1 : -1;
  return key === 'ArrowRight' || key === 'ArrowLeft' ? (marks[marks.indexOf(from) + delta] ?? null) : null;
}

/** Arrow, Home and End keys over the marks inside `root`: they move focus, and the key is taken only when it did. */
export function moveMarkFocus(event: { key: string; target: EventTarget; currentTarget: HTMLElement; preventDefault: () => void }, axis: 'x' | 'y' | 'grid'): void {
  const marks = [...event.currentTarget.querySelectorAll<HTMLElement>(MARK)];
  const at = marks.findIndex((mark) => mark === event.target);
  if (at < 0) {
    return;
  }
  const from = marks[at];
  const next =
    axis === 'grid' ? (from === undefined ? null : tableStep(event.key, from)) : marks[stepIndex(event.key, at, marks.length, axis) ?? -1];
  if (next !== undefined && next !== null) {
    event.preventDefault();
    next.focus();
  }
}
