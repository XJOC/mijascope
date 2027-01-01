import { useLocation } from 'react-router';

import type { Layout } from '../../api/types';
import { SkeletonBar } from '../../components/Skeleton';
import { RowsLoading } from '../admin/RowsLoading';
import { LIST_COLUMNS, RECENT_COLUMNS } from '../browse/spans';
import { TileSkeletons } from '../browse/TileSkeletons';
import { DeskFrame } from '../builder/DeskFrame';
import { SearchLoading, StartFrame, StartLine, TablesLoading } from '../builder/StartFrame';
import { DashboardSkeleton } from '../dashboards/DashboardSkeleton';
import { useBoardLayout } from '../dashboards/useBoardLayout';
import { CellSkeletons } from './data/CellSkeletons';
import { pageLook, type PageLook } from './pageShape';
import { FormShape, IdentityShape, LinksShape, LogShape, SplitShape } from './SettingsSkeletons';
import { Busy, Fields, Head, useGround } from './skeletonParts';

const COLUMNS = ['w-10', 'w-24', 'w-20', 'w-28', 'w-16'] as const;
// As the question's own page: joined, the answer runs to the window's edges; spaced, it is a card.
const ANSWER: Record<Layout, { page: string; stage: string }> = {
  seamed: { page: 'h-[calc(100%+var(--spacing)*6)]', stage: '-mx-6 border-y border-seam max-phone:-mx-3.5' },
  spaced: { page: 'h-full', stage: 'rounded-sheet' },
};
const EDITOR = 'flex h-full flex-col *:min-h-0 *:flex-1 max-phone:h-auto';

/** The rows of a table while they are read. */
export function TableSkeleton() {
  return (
    <Busy>
      {Array.from({ length: 14 }, (_, row) => (
        <div key={row} className="flex h-11 items-center justify-between gap-6 border-b border-grid px-6 max-phone:px-3.5">
          {COLUMNS.map((width, column) => <SkeletonBar key={width} className={`${width} ${column > 2 ? 'max-phone:hidden' : ''}`} />)}
        </div>
      ))}
    </Busy>
  );
}

/** An answer, with its tools over it, that takes what is left of the window. */
export function AnswerSkeleton({ crumb = false }: { crumb?: boolean }) {
  const look = ANSWER[useBoardLayout()];
  const ground = useGround();
  return (
    <div className={`flex flex-col max-phone:h-auto ${look.page}`}>
      <Head crumb={crumb} />
      <div className={`my-3 flex min-h-control items-center justify-between gap-4 ${ground}`}>
        <SkeletonBar className="w-24" />
        <SkeletonBar className="w-40 max-phone:hidden" />
      </div>
      <div className={`min-h-0 flex-1 overflow-hidden bg-panel ${look.stage}`}><TableSkeleton /></div>
    </div>
  );
}

const PLAN = ['h-20', 'h-20', 'h-20 col-span-2', 'h-28 col-span-2', 'h-28 col-span-2'] as const;

/** A board's name and filters, and its cards: drawn small where they stand, and a list on a phone. */
function Plan() {
  const ground = useGround();
  return (
    <Busy className="flex flex-col gap-6">
      <Head />
      <div className={`flex gap-2 ${ground}`}>{[0, 1, 2].map((filter) => <SkeletonBar key={filter} className="h-control w-24 rounded-sm" />)}</div>
      <div className={`flex items-center justify-between gap-4 ${ground}`}>
        <SkeletonBar className="w-28" />
        <SkeletonBar className="h-control w-44 rounded-sm" />
      </div>
      <div className="grid grid-cols-4 overflow-hidden rounded-md border border-seam bg-panel max-phone:grid-cols-1">
        {PLAN.map((card, index) => (
          <div key={index} className={`flex flex-col gap-2.5 border-e border-b border-seam p-3.5 max-phone:col-span-1 max-phone:h-auto max-phone:border-e-0 ${card}`}>
            <SkeletonBar className="w-1/3" />
            <SkeletonBar className="w-1/5" />
          </div>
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

function Home() {
  const ground = useGround();
  return (
    <div>
      <Head action={false} />
      <div className={ground}><SkeletonBar className="mt-7 mb-4 w-32" /></div>
      <TileSkeletons count={3} className={RECENT_COLUMNS} />
    </div>
  );
}

function Tables({ crumb }: { crumb: boolean }) {
  const ground = useGround();
  return (
    <div className="flex flex-col gap-4">
      <Head crumb={crumb} />
      <div className={ground}><SkeletonBar className="h-control w-80 max-w-full rounded-md" /></div>
      <CellSkeletons count={10} />
    </div>
  );
}

function Shape({ shape, crumb = false }: PageLook) {
  switch (shape) {
    case 'board': return <DashboardSkeleton />;
    case 'home': return <Home />;
    case 'tiles': return <div className="flex flex-col gap-4.5"><Head crumb={crumb} /><TileSkeletons count={4} className={LIST_COLUMNS} /></div>;
    case 'databases': return <div className="flex flex-col gap-4"><Head /><CellSkeletons count={5} marked /></div>;
    case 'tables': return <Tables crumb={crumb} />;
    case 'answer': return <AnswerSkeleton crumb={crumb} />;
    case 'plan': return <Plan />;
    case 'desk': return <Desk steps={false} />;
    case 'steps': return <Desk steps />;
    case 'start': return <Start />;
    case 'list': return <div className="flex max-w-5xl flex-col gap-4"><Head crumb={crumb} /><RowsLoading /></div>;
    case 'split': return <SplitShape crumb={crumb} />;
    case 'form': return <FormShape crumb={crumb} />;
    case 'links': return <LinksShape />;
    case 'identity': return <IdentityShape />;
    case 'log': return <LogShape />;
  }
}

/** The open page's own shape, while its code or what it stands on is on the way. */
export function PageSkeleton() {
  const { pathname, search } = useLocation();
  return <Shape {...pageLook(pathname, search)} />;
}
