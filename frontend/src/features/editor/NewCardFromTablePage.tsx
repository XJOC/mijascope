import { useState } from 'react';
import { useSearchParams } from 'react-router';

import type { DashboardView, WorkspaceDatabase, WorkspaceTree } from '../../api/types';
import { ErrorState, NotFound } from '../../components/ErrorState';
import { t } from '../../i18n';
import { useMe } from '../auth/useMe';
import { CreateDialog } from '../create/CreateDialog';
import { newChoices } from '../create/newChoices';
import { LockLine } from '../dashboards/Lock';
import { PagePadding } from '../dashboards/PagePadding';
import { useDashboard } from '../dashboards/useDashboard';
import { parseProjectId, tablesPath } from '../explorer/schema';
import { useWorkspaceTree } from '../workspace/useWorkspaceTree';
import { cardAccess, useCardDatabases } from './cardAccess';
import { CardEditor } from './CardEditor';
import { NoFolder } from './closedPage';
import { DashboardPick } from './DashboardPick';
import { Waiting } from './WidgetEditorPage';

/** What the editor shows before a dashboard is picked: no cards and no filters. */
const NO_DASHBOARD: DashboardView = { id: 0, folder_id: 0, title: '', description: '', filters: [], tabs: [], widgets: [], can_build: false, lock: null, delete_lock: null, filters_locked: false };

interface CardFromTableProps {
  projectId: number;
  table: string | null;
  admin: boolean;
  tree: WorkspaceTree;
  databases: readonly WorkspaceDatabase[];
}

/** The editor, over the dashboard picked or made in its header. */
function CardFromTable({ projectId, table, admin, tree, databases }: CardFromTableProps) {
  const [dashboardId, setDashboardId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  // The editor stays mounted while the chosen dashboard loads, so a question already built is not lost.
  const chosen = useDashboard(dashboardId ?? 0, dashboardId !== null);
  const choices = newChoices(tree.projects, admin, { dashboardId, folderId: null }, true);
  if (choices?.dashboardFolder === undefined) {
    return <PagePadding><NoFolder admin={admin} /></PagePadding>;
  }
  // A public link holds a builder off the whole dashboard, which the tree does not say.
  const held = chosen.data !== undefined && chosen.data.lock !== null;
  const base = tablesPath(projectId);
  const crumbs = [{ label: t('workspace.tables'), to: base }, ...(table === null ? [] : [{ label: table, to: `${base}/${encodeURIComponent(table)}` }])];
  return (
    <>
      <CardEditor
        key="new"
        dashboard={dashboardId === null ? NO_DASHBOARD : (chosen.data ?? NO_DASHBOARD)}
        widget={null}
        databaseId={projectId}
        databases={databases}
        access={cardAccess(admin, null, databases)}
        entry={{ builder: true, table, needsDashboard: dashboardId === null || chosen.data === undefined || held }}
        chrome={{
          crumbs,
          cancelTo: table === null ? base : `${base}/${encodeURIComponent(table)}`,
          dashboardPick: (
            <>
              <DashboardPick folders={choices.buildable} value={dashboardId} onChange={setDashboardId} creating={creating} onCreate={() => setCreating(true)} />
              {held && <LockLine className="mt-2">{t('lock.dashboard')}</LockLine>}
              {chosen.isLoadingError && <ErrorState error={chosen.error} onRetry={() => void chosen.refetch()} />}
            </>
          ),
        }}
      />
      {creating && (
        <CreateDialog
          kind="dashboard"
          choices={choices}
          onClose={(made) => {
            setCreating(false);
            setDashboardId(made ?? dashboardId);
          }}
        />
      )}
    </>
  );
}

/**
 * `/editor/new?project=<id>&table=<name>`: a new card in the question builder with the table chosen, and no
 * dashboard until one is picked or made in the header (PROJECT_PLAN section 8, "المحرر والمنشئ"). The explorer links here.
 */
export function NewCardFromTablePage() {
  const [search] = useSearchParams();
  const projectId = parseProjectId(search.get('project') ?? undefined);
  const admin = useMe().data?.role === 'admin';
  const tree = useWorkspaceTree();
  const { query, databases } = useCardDatabases(admin);
  if (projectId === null || (databases !== null && databases.find((item) => item.id === projectId)?.kind !== 'mysql')) {
    return (
      <PagePadding>
        <NotFound message={t('state.not_found')} />
      </PagePadding>
    );
  }
  // Making a dashboard reads the tree again. A refusal then must not take the question being built off the page.
  if (tree.data === undefined) {
    return <Waiting query={tree} />;
  }
  if (databases === null) {
    return <Waiting query={query} />;
  }
  return <CardFromTable projectId={projectId} table={search.get('table')} admin={admin} tree={tree.data} databases={databases} />;
}
