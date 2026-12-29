import type { BuilderCondition, BuilderDef, ColumnRef } from '../../api/builder';
import type { DashboardFilter, FilterKind } from '../../api/types';
import type { ColumnKind } from './columnKind';

export interface FilterProblem {
  /** Index in `conditions`. */
  condition: number;
  /** The filter name the condition uses. */
  name: string;
  /** `missing`: the dashboard has no such filter. `wrong_kind`: it has one of a kind the condition cannot read. */
  problem: 'missing' | 'wrong_kind';
}

/** The kinds of filter a list of values comes from. `own` is the column's kind, where the database reads no other. */
export function listKinds(own?: ColumnKind): FilterKind[] {
  const kinds: FilterKind[] = ['text', 'number'];
  return own === undefined ? kinds : kinds.filter((kind) => kind === own);
}

/** The filter names a condition uses, with the kinds it can read them as. */
export function usedFilters(condition: BuilderCondition, own?: ColumnKind): { name: string; kinds: FilterKind[] }[] {
  switch (condition.op) {
    case 'filter':
      return [{ name: condition.filter, kinds: listKinds(own) }];
    case 'filter_month':
      return [{ name: condition.filter, kinds: ['date'] }];
    case 'filter_range':
      return [condition.from, condition.to]
        .filter((name): name is string => name !== undefined && name !== null)
        .map((name) => ({ name, kinds: ['date'] }));
    default:
      return [];
  }
}

/**
 * Filters the saved question needs that the dashboard does not have, or has as another kind. The server
 * does not check this, since filters change after saving: the editor marks the condition instead. `ownKind` answers
 * for a column on a database that reads a filter of the column's own kind alone.
 */
export function filterProblems(
  def: BuilderDef,
  filters: Pick<DashboardFilter, 'name' | 'kind'>[],
  ownKind: (column: ColumnRef) => ColumnKind | undefined = () => undefined,
): FilterProblem[] {
  const problems: FilterProblem[] = [];
  def.conditions.forEach((condition, index) => {
    for (const { name, kinds } of usedFilters(condition, ownKind(condition.column))) {
      const found = filters.find((f) => f.name === name);
      if (found === undefined) {
        problems.push({ condition: index, name, problem: 'missing' });
      } else if (!kinds.includes(found.kind)) {
        problems.push({ condition: index, name, problem: 'wrong_kind' });
      }
    }
  });
  return problems;
}
