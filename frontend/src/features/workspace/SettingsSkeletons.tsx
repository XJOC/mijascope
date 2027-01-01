import { ON_GROUND, SkeletonBar } from '../../components/Skeleton';
import { IdentityLoading } from '../admin/identity/IdentityLoading';
import { LinksSkeleton } from '../admin/links/LinksSkeleton';
import { InspectorSkeleton, ListSkeleton } from '../admin/querylog/LogSkeletons';
import { RowsLoading } from '../admin/RowsLoading';
import { Busy, Fields, Head } from './skeletonParts';

const EDGES = 'flex h-full min-h-0 flex-col max-phone:h-auto';

/** The settings' own forms: fields on a card, and beside them what they make. */
export function FormShape({ crumb }: { crumb: boolean }) {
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
export function SplitShape({ crumb }: { crumb: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_22.5rem] gap-6 max-sheet:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-4"><Head crumb={crumb} /><RowsLoading /></div>
      <div className="flex flex-col gap-5 self-start rounded-sheet bg-panel p-5 max-sheet:hidden"><Fields /></div>
    </div>
  );
}

/** The public links: how long they have been unopened, then their table as wide as the page. */
export function LinksShape() {
  return (
    <div className="flex max-w-6xl flex-col gap-4">
      <Head action={false} />
      <div className={ON_GROUND}><SkeletonBar className="h-field w-80 max-w-full rounded-md" /></div>
      <LinksSkeleton />
    </div>
  );
}

/** The identity's steps beside its frames; on a phone the steps alone, over the bar that saves them. */
export function IdentityShape() {
  return (
    <div className={EDGES}>
      <div className="border-b border-seam px-6 pt-4 pb-3.5 max-phone:px-3.5 max-phone:py-3.5"><Head /></div>
      <IdentityLoading />
      <div className="fixed inset-x-0 bottom-0 flex gap-2 border-t border-seam-strong bg-panel px-3.5 pt-2 pb-2.5 *:flex-1 phone:hidden">
        <SkeletonBar className="h-control rounded-sm" />
        <SkeletonBar className="h-control rounded-sm" />
        <SkeletonBar className="h-control rounded-sm" />
      </div>
    </div>
  );
}

/** The query log: its filters, its list under two tabs, and on a wide screen the details of one row. */
export function LogShape() {
  return (
    <div className={EDGES}>
      <div className="px-6 pt-4 pb-3 max-phone:px-3.5 max-phone:pt-3.5"><Head action={false} /></div>
      <div className={`${ON_GROUND} flex flex-wrap gap-2 border-b border-seam px-6 pb-3.5 max-phone:grid max-phone:grid-cols-2 max-phone:gap-1.5 max-phone:px-3.5 max-phone:pb-3`}>
        <SkeletonBar className="h-field w-64 rounded-md max-phone:col-span-full max-phone:w-full" />
        {['status', 'source', 'person', 'database'].map((filter) => <SkeletonBar key={filter} className="h-field w-28 rounded-md max-phone:w-full" />)}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_22.5rem] max-sheet:grid-cols-1 max-phone:block">
        <div className="@container min-w-0 overflow-hidden bg-panel">
          <div className="flex h-11 items-center gap-6 border-b border-seam px-5"><SkeletonBar className="w-20" /><SkeletonBar className="w-24" /></div>
          <ListSkeleton />
        </div>
        <div className="border-s border-seam bg-panel px-4 pt-3.5 pb-4.5 max-sheet:hidden"><InspectorSkeleton /></div>
      </div>
    </div>
  );
}
