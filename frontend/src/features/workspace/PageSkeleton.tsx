import type { ReactNode } from 'react';
import { useLocation } from 'react-router';

import type { Layout } from '../../api/types';
import { ON_GROUND, SkeletonBar } from '../../components/Skeleton';
import { t } from '../../i18n';
import { RowsLoading } from '../admin/RowsLoading';
import { LIST_COLUMNS, RECENT_COLUMNS } from '../browse/spans';
import { TileSkeletons } from '../browse/TileSkeletons';
import { DeskFrame } from '../builder/DeskFrame';
import { SearchLoading, StartFrame, StartLine, TablesLoading } from '../builder/StartFrame';
import { DashboardSkeleton } from '../dashboards/DashboardSkeleton';
import { useBoardLayout } from '../dashboards/useBoardLayout';
import { CellSkeletons } from './data/CellSkeletons';
import { joinsSheet } from './pageLayout';
import { pageLook, type PageLook } from './pageShape';

const COLUMNS = ['w-10', 'w-24', 'w-20', 'w-28', 'w-16'] as const;
const FIELDS = ['w-20', 'w-28', 'w-16', 'w-24'] as const;
// As the question's own page: joined, the answer runs to the window's edges; spaced, it is a card.
const ANSWER: Record<Layout, { page: string; stage: string }> = {
  seamed: { page: 'h-[calc(100%+var(--spacing)*6)]', stage: '-mx-6 border-y border-seam max-phone:-mx-3.5' },
  spaced: { page: 'h-full', stage: 'rounded-sheet' },
};
const EDITOR = 'flex h-full flex-col *:min-h-0 *:flex-1 max-phone:h-auto';

function Busy({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div role="status" aria-label={t('state.loading')} aria-busy="true" className={className}>{children}</div>;
}

/** The way back where the page has one, the headline, and at the end of its line what is done to the page. */
function Head({ crumb = false, action = true }: { crumb?: boolean; action?: boolean }) {
  const { pathname } = useLocation();
  const layout = useBoardLayout();
  const joined = layout === 'seamed' && joinsSheet(pathname);
  return (
    <div className={joined ? '' : ON_GROUND}>
      {crumb && <SkeletonBar className="mt-1 mb-3 w-44" />}
      <div className="flex min-h-control items-center justify-between gap-4">
        <SkeletonBar className="h-8 w-56 max-w-2/3" />
        {action && <SkeletonBar className="h-control w-32 rounded-sm max-phone:hidden" />}
      </div>
    </div>
  );
}

function Fields() {
  return FIELDS.map((width) => (
    <div key={width} className="flex flex-col gap-2.5">
      <SkeletonBar className={width} />
      <SkeletonBar className="h-field rounded-md" />
    </div>
  ));
}

function Rows() {
  return Array.from({ length: 14 }, (_, row) => (
    <div key={row} className="flex h-11 items-center justify-between gap-6 border-b border-grid px-6 max-phone:px-3.5">
      {COLUMNS.map((width, column) => <SkeletonBar key={width} className={`${width} ${column > 2 ? 'max-phone:hidden' : ''}`} />)}
    </div>
  ));
}

/** The rows of a table while they are read. */
export function TableSkeleton() {
  return <Busy><Rows /></Busy>;
}

/** An answer, with its tools over it, that takes what is left of the window. */
export function AnswerSkeleton({ crumb = false }: { crumb?: boolean }) {
  const look = ANSWER[useBoardLayout()];
  return (
    <div className={`flex flex-col max-phone:h-auto ${look.page}`}>
      <Head crumb={crumb} />
      <div className="my-3 flex min-h-control items-center justify-between gap-4">
        <SkeletonBar className="w-24" />
        <SkeletonBar className="w-40 max-phone:hidden" />
      </div>
      <div className={`min-h-0 flex-1 overflow-hidden bg-panel ${look.stage}`}><TableSkeleton /></div>
    </div>
  );
}

/** A board drawn small, under its name and its filters. */
function Plan() {
  return (
    <Busy className="flex flex-col gap-6">
      <Head />
      <div className="flex gap-2">{FIELDS.slice(1).map((width) => <SkeletonBar key={width} className="h-control w-24 rounded-sm" />)}</div>
      <div className="grid grid-cols-4 overflow-hidden rounded-md border border-seam bg-panel max-phone:grid-cols-2">
        {['col-span-1', 'col-span-1', 'col-span-2', 'col-span-2', 'col-span-2'].map((span, index) => (
          <div key={index} className={`${span} ${index > 2 ? 'h-36' : 'h-20'} border-e border-b border-seam p-3.5`}><SkeletonBar className="w-1/3" /></div>
        ))}
      </div>
    </Busy>
  );
}

/** An editor: its fields and what they make, or a new question's steps, in the frame it will open in. */
function Desk({ steps }: { steps: boolean }) {
  const layout = useBoardLayout();
  const head = <div className="px-6 pt-3 max-phone:px-3.5 max-phone:pt-2.5"><Head /></div>;
  const step = <SkeletonBar className="h-17 rounded-md" />;
  return (
    <div className={EDITOR}>
      <DeskFrame
        shape={layout}
        onBoard={false}
        head={head}
        hugs={steps}
        side={steps ? null : <aside className="flex flex-col gap-5 px-6 py-5 max-phone:px-3.5"><Fields /></aside>}
      >
        <Busy className="flex flex-col gap-7 px-6 pt-5 pb-7 max-phone:px-3.5">
          {steps ? <>{step}{step}{step}</> : <SkeletonBar className="h-64 rounded-md" />}
        </Busy>
      </DeskFrame>
    </div>
  );
}

/** The page a new question starts on. */
function Start() {
  return (
    <div className={EDITOR}>
      <div className={`max-phone:min-h-[calc(100dvh-52px)] ${useBoardLayout() === 'seamed' ? 'on-sheet bg-panel' : ''}`}>
        <StartFrame head={null}>
          <StartLine database={null}><SearchLoading /></StartLine>
          <TablesLoading />
        </StartFrame>
      </div>
    </div>
  );
}

/** The settings' own forms: fields on a card, and beside them what they make. */
function Form({ crumb }: { crumb: boolean }) {
  return (
    <Busy className="flex flex-col gap-4">
      <Head crumb={crumb} />
      <div className="grid grid-cols-[minmax(0,25rem)_minmax(0,1fr)] items-start gap-6 max-sheet:grid-cols-1">
        <div className="flex flex-col gap-5 rounded-sheet bg-panel p-5"><Fields /></div>
        <div className="rounded-sheet bg-panel p-5 max-sheet:hidden"><SkeletonBar className="h-64 rounded-md" /></div>
      </div>
    </Busy>
  );
}

/** A list on its card, and on a wide screen the details of one of its rows. */
function Split({ crumb }: { crumb: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_22.5rem] gap-6 max-sheet:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-4"><Head crumb={crumb} /><RowsLoading /></div>
      <div className="flex flex-col gap-5 self-start rounded-sheet bg-panel p-5 max-sheet:hidden"><Fields /></div>
    </div>
  );
}

/** A settings page laid out edge to edge under its head: the identity's steps and frames, or the log and its details. */
function Edges({ columns, children }: { columns: string; children: ReactNode }) {
  return (
    <Busy className="flex h-full min-h-0 flex-col max-phone:h-auto">
      <div className="px-6 pt-4 pb-3.5 max-phone:px-3.5"><Head /></div>
      <div className={`grid min-h-0 flex-1 border-t border-seam max-phone:block ${columns}`}>{children}</div>
    </Busy>
  );
}

const DETAILS = 'flex flex-col gap-5 bg-panel px-4 py-5';

function Shape({ shape, crumb = false }: PageLook) {
  switch (shape) {
    case 'board': return <DashboardSkeleton />;
    case 'home': return (
      <div>
        <Head action={false} />
        <SkeletonBar className="mt-7 mb-4 w-32" />
        <TileSkeletons count={3} className={RECENT_COLUMNS} />
      </div>
    );
    case 'tiles': return <div className="flex flex-col gap-4.5"><Head crumb={crumb} /><TileSkeletons count={4} className={LIST_COLUMNS} /></div>;
    case 'databases': return <div className="flex flex-col gap-4"><Head /><CellSkeletons count={5} marked /></div>;
    case 'tables': return (
      <div className="flex flex-col gap-4">
        <Head crumb={crumb} />
        <SkeletonBar className="h-control w-80 max-w-full rounded-md" />
        <CellSkeletons count={10} />
      </div>
    );
    case 'answer': return <AnswerSkeleton crumb={crumb} />;
    case 'plan': return <Plan />;
    case 'desk': return <Desk steps={false} />;
    case 'steps': return <Desk steps />;
    case 'start': return <Start />;
    case 'list': return <div className="flex max-w-5xl flex-col gap-4"><Head crumb={crumb} /><RowsLoading /></div>;
    case 'split': return <Split crumb={crumb} />;
    case 'form': return <Form crumb={crumb} />;
    case 'identity': return (
      <Edges columns="grid-cols-[400px_minmax(0,1fr)] max-sheet:grid-cols-[360px_minmax(0,1fr)]">
        <div className={`${DETAILS} border-e border-seam`}><Fields /></div>
        <div className={`${ON_GROUND} grid grid-cols-2 gap-4 px-6 py-5 max-sheet:grid-cols-1 max-phone:hidden`}>
          <SkeletonBar className="h-130 rounded-md" />
          <SkeletonBar className="h-130 rounded-md max-sheet:hidden" />
        </div>
      </Edges>
    );
    case 'log': return (
      <Edges columns="grid-cols-[minmax(0,1fr)_22.5rem] max-sheet:grid-cols-1">
        <div className="overflow-hidden bg-panel"><Rows /></div>
        <div className={`${DETAILS} border-s border-seam max-sheet:hidden`}><Fields /></div>
      </Edges>
    );
  }
}

/** The open page's own shape, while its code or what it stands on is on the way. */
export function PageSkeleton() {
  const { pathname, search } = useLocation();
  return <Shape {...pageLook(pathname, search)} />;
}
