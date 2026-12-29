// "أضف إلى لوحة" on a question's page: pick a board they build, and its tab, or name a new one, and the card goes at
// its end.

import { useId, useState } from 'react';
import { useNavigate } from 'react-router';

import { placeQuestion, questionKeys } from '../../api/questions';
import type { DashboardView, Question, WorkspaceFolder } from '../../api/types';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { ErrorState } from '../../components/ErrorState';
import { Field, inputClass, RequestError } from '../../components/form';
import { Icon } from '../../components/icons';
import { PickList, type PickItem } from '../../components/PickList';
import { Skeleton } from '../../components/Skeleton';
import { t } from '../../i18n';
import { useAdminMutation } from '../admin/adminQueries';
import { useMe } from '../auth/useMe';
import { useCreateDashboard } from '../browse/useBrowseActions';
import { newChoices } from '../create/newChoices';
import { LockLine } from '../dashboards/Lock';
import { hasTabs, TAB_PARAM } from '../dashboards/tabs';
import { usePeekDashboard } from '../dashboards/useDashboard';
import { useWorkspaceTree, WORKSPACE_TREE_KEY } from '../workspace/useWorkspaceTree';
import { folderOf, pathName, type FolderPath } from '../workspace/treeModel';
import { buildableDashboards } from './access';
import { placing } from './placing';

/** The list's first choice, a board that is not made yet. No saved one has this id. */
const NEW_BOARD = 0;

type Board = Pick<DashboardView, 'id' | 'widgets'>;

function boards(projects: readonly WorkspaceFolder[], admin: boolean, question: Question): PickItem[] {
  const holding = new Set(question.dashboards.map((dashboard) => dashboard.id));
  return buildableDashboards(projects, admin).map(({ dashboard, path }) => ({
    id: dashboard.id,
    label: dashboard.title,
    detail: pathName(path),
    icon: <Icon name="grid" className="text-muted" />,
    note: holding.has(dashboard.id) ? t('question.already_there') : undefined,
  }));
}

function TabPick({ view, value, onChange }: { view: DashboardView; value: number; onChange: (tabId: number) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label text-muted">
        {t('tabs.card_tab')}
      </label>
      <select id={id} value={value} onChange={(event) => onChange(Number(event.target.value))} className={inputClass}>
        {view.tabs.map((tab) => (
          <option key={tab.id} value={tab.id}>
            {tab.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** The picked board: its tab to choose, or why nothing can be added to it. Read when it is picked, for its tabs. */
function useTarget(dashboardId: number | null) {
  const query = usePeekDashboard(dashboardId ?? 0, dashboardId !== null);
  const [picked, setPicked] = useState<number | null>(null);
  const view = dashboardId === null ? undefined : query.data;
  const tabId = view === undefined || !hasTabs(view.tabs) ? null : (view.tabs.find((tab) => tab.id === picked)?.id ?? view.tabs[0]?.id ?? null);
  // A public link holds a builder off the whole board.
  return { query, view, tabId, setTab: setPicked, locked: view !== undefined && view.lock !== null };
}

/** A board of the typed name, made once: a card refused after it goes on the same board at the next try. */
function useNewBoard(folder: FolderPath | undefined) {
  const [name, setName] = useState('');
  const [made, setMade] = useState<Board | null>(null);
  const create = useCreateDashboard();
  async function make(): Promise<Board | null> {
    if (made !== null || folder === undefined) {
      return made;
    }
    const saved = await create.mutateAsync({ folderId: folderOf(folder).id, title: name });
    const board = saved === null ? null : { id: saved.id, widgets: [] };
    setMade(board);
    return board;
  }
  return { name, setName, named: name.trim() !== '', made: made !== null, make };
}

/** The boards to pick from, and where a new one goes: the question's own folder when they build there. */
function useBoards(question: Question) {
  const admin = useMe().data?.role === 'admin';
  const projects = useWorkspaceTree().data?.projects ?? [];
  // As they were when it opened: the board being made must not join the list while its card is saved.
  const [saved] = useState(() => boards(projects, admin, question));
  const folder = newChoices(projects, admin, { dashboardId: null, folderId: question.folder_id }, true)?.dashboardFolder;
  const fresh: PickItem[] = folder === undefined ? [] : [
    { id: NEW_BOARD, label: t('browse.new_dashboard'), detail: pathName(folder), icon: <Icon name="gridPlus" className="text-muted" /> },
  ];
  return { items: [...fresh, ...saved], none: saved.length === 0, folder };
}

/** Puts the card on the picked board, or with none picked on the one `make` makes. */
function useAdd(question: Question, tabId: number | null, make: () => Promise<Board | null>) {
  const navigate = useNavigate();
  const add = useAdminMutation(async (picked: Board | null) => {
    const board = picked ?? (await make());
    return { board, card: board === null ? null : await placeQuestion(placing(board, question, tabId)) };
  }, [questionKeys.all, WORKSPACE_TREE_KEY, ['dashboards']]);

  function run(picked: Board | null) {
    add.mutate(picked, {
      // The board opens on the new card, ringed, where it can be moved and sized.
      onSuccess: ({ board, card }) => {
        const params = new URLSearchParams();
        if (tabId !== null) {
          params.set(TAB_PARAM, String(tabId));
        }
        if (card !== null) {
          params.set('card', String(card.id));
        }
        if (board !== null) {
          void navigate(`/dashboards/${String(board.id)}?${params.toString()}`);
        }
      },
    });
  }
  return { run, pending: add.isPending, error: add.error };
}

export function AddToDashboardDialog({ question, onClose }: { question: Question; onClose: () => void }) {
  const { items, none, folder } = useBoards(question);
  const [chosen, setChosen] = useState<number | null>(none ? NEW_BOARD : null);
  const isNew = chosen === NEW_BOARD;
  const { query, view, tabId, setTab, locked } = useTarget(isNew ? null : chosen);
  const fresh = useNewBoard(folder);
  const add = useAdd(question, tabId, fresh.make);
  // The card was refused after its new board was made: the next try goes on that board, whose name is settled.
  const left = fresh.made && !add.pending;
  // Whoever sees the folder will see the card. With no list to name the folder, the field does.
  const place = none && folder ? `${t('create.folder')}: ${pathName(folder)}` : undefined;
  const target = isNew ? null : view;
  const ready = !add.pending && (isNew ? fresh.named : target !== undefined && !locked);

  return (
    <Dialog
      title={t('question.add_to_board_title').replace('{name}', question.title)}
      busy={add.pending}
      onClose={onClose}
      onSubmit={() => ready && target !== undefined && add.run(target)}
      actions={
        <>
          <Button disabled={add.pending} onClick={onClose}>
            {t('action.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={!ready}>
            {add.pending ? t('form.saving') : t('question.add_submit')}
          </Button>
        </>
      }
    >
      {!none && <PickList label={t('question.board_list')} items={items} chosen={chosen} onChoose={setChosen} />}
      {isNew && (
        <Field label={t('question.new_board_name')} hint={left ? t('question.new_board_made') : place}>
          {(field) => (
            <input {...field} value={fresh.name} disabled={add.pending || fresh.made} autoComplete="off" onChange={(event) => fresh.setName(event.target.value)} className={inputClass} />
          )}
        </Field>
      )}
      {!isNew && chosen !== null && query.isPending && <Skeleton lines={2} />}
      {!isNew && chosen !== null && query.isError && <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
      {view !== undefined && locked && <LockLine>{t('lock.dashboard')}</LockLine>}
      {view !== undefined && !locked && tabId !== null && <TabPick view={view} value={tabId} onChange={setTab} />}
      <RequestError error={add.error} />
    </Dialog>
  );
}
