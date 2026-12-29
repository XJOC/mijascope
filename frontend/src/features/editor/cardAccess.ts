import type { UseQueryResult } from '@tanstack/react-query';

import type { WorkspaceDatabase } from '../../api/types';
import { useProjects } from '../admin/adminQueries';
import { answers, DIALECTS, type Dialect } from '../builder/dialect';
import type { QueryWidget } from '../dashboards/cardKind';
import { authorable } from '../questions/access';
import { useWorkspaceTree } from '../workspace/useWorkspaceTree';
import { usesBuilderSummary } from './previewInput';
import type { CardAccess } from './useBuilderCard';
import type { WidgetForm } from './widgetInput';

interface CardDatabases {
  /** The request behind the list, for its loading and error states. */
  query: UseQueryResult<unknown>;
  /** Null until the list arrives. */
  databases: readonly WorkspaceDatabase[] | null;
}

export function cardDatabases(databases: readonly WorkspaceDatabase[]): WorkspaceDatabase[] {
  return databases.filter(authorable);
}

/** How a database of the list writes SQL; null for one that is not in it. */
export function dialectOf(databases: readonly Pick<WorkspaceDatabase, 'id' | 'kind'>[], id: number): Dialect | null {
  const kind = databases.find((db) => db.id === id)?.kind;
  return kind === undefined ? null : DIALECTS[kind];
}

/** Whether somebody wrote SQL of their own into the question or beside it. */
function holdsSql(form: Pick<WidgetForm, 'builder' | 'rows_sql'>): boolean {
  for (let stage = form.builder; stage; stage = stage.source ?? null) {
    if (stage.computed.length > 0) return true;
  }
  return form.rows_sql.trim() !== '';
}

/**
 * Where a draft may go. SQL somebody wrote never goes to a database they only build on, and inside a question it reads
 * one kind of database, as do the summaries the server writes. A plain question goes wherever all of it has an answer.
 */
export function draftDatabases(form: WidgetForm, inBuilder: boolean, databases: readonly WorkspaceDatabase[]): readonly WorkspaceDatabase[] {
  const def = inBuilder ? form.builder : null;
  const plain = def !== null && !holdsSql(form);
  const open = plain ? databases : databases.filter((db) => !db.builder_only);
  if (def === null) return open;
  const kind = databases.find((db) => db.id === form.project_id)?.kind;
  const moves = plain && !usesBuilderSummary(form.visual_config);
  return open.filter((db) => db.kind === kind || (moves && answers(DIALECTS[db.kind], def)));
}

export function useCardDatabases(admin: boolean): CardDatabases {
  const projects = useProjects(admin);
  const tree = useWorkspaceTree();
  if (admin) {
    return { query: projects, databases: projects.data ?? null };
  }
  // A list that failed to refresh keeps its last answer, and with it the question being written.
  return { query: tree, databases: tree.data === undefined ? null : cardDatabases(tree.data.databases) };
}

/**
 * What this person may write of a card, which is a question about the database it reads: a matching grant edits
 * the query, otherwise only its looks. `databases` is the list above, and `widget` is null for a new card.
 */
export function cardAccess(admin: boolean, widget: Pick<QueryWidget, 'project_id' | 'builder'> | null, databases: readonly Pick<WorkspaceDatabase, 'id' | 'builder_only' | 'field_scope'>[]): CardAccess {
  if (admin) {
    return 'admin';
  }
  if (widget === null) return 'uses';
  const db = databases.find((item) => item.id === widget.project_id);
  // The server withholds the definition when an existing query needs SQL access.
  if (!db || !authorable(db) || (db.builder_only && !widget.builder)) return 'looks';
  return 'uses';
}
