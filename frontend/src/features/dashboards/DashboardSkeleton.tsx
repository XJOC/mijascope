import { useMatch } from 'react-router';

import { ON_GROUND, SkeletonBar } from '../../components/Skeleton';
import { t } from '../../i18n';
import { useShell } from '../workspace/shell';
import { ARRANGE_COLUMNS, ARRANGE_END, boardClass, cellFrame, cellRoom, pageBox } from './grid';
import { useBoardLayout } from './useBoardLayout';

// The names on the strip, the filters, and the cells of the first board: what a
// dashboard usually opens with, since its tabs are unknown until it arrives.
const TAB_NAMES = ['w-14', 'w-20', 'w-16', 'w-24'] as const;
// Two figures, which share a phone's row, then the wider cards.
const CELLS = ['col-span-1', 'col-span-1', 'col-span-2', 'col-span-2', 'col-span-2'] as const;
const PLACES = ['w-24', 'w-32', 'w-20', 'w-28', 'w-24'] as const;

/** Beside a board that is being arranged, its map; on a phone the map is over the list of its cards. */
function MapShape() {
  return (
    <div aria-hidden="true" className={ARRANGE_END}>
      <div className="flex flex-col gap-2.5 border-b border-seam px-4 py-3.5 max-phone:-mx-3.5 max-phone:border-y max-phone:bg-panel max-phone:px-3.5">
        <SkeletonBar className="w-24" />
        <SkeletonBar className="h-44 rounded-sm" />
      </div>
      <div className="flex flex-col gap-3 px-4 py-3.5 max-phone:hidden">
        {PLACES.map((width, index) => <SkeletonBar key={index} className={width} />)}
      </div>
      <div className="hidden flex-col gap-2 py-3 max-phone:flex">
        {PLACES.map((width, index) => (
          <div key={index} className="flex min-h-13.5 items-center justify-between rounded-md border border-seam bg-panel px-3">
            <SkeletonBar className={width} />
            <SkeletonBar className="w-12" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The filters, and the tab strip on its seam. */
function Controls() {
  return (
    <div className="mt-3 mb-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
      <div className="flex gap-2 max-phone:w-full max-phone:*:flex-1">
        <SkeletonBar className="h-field w-36" />
        <SkeletonBar className="h-field w-36" />
      </div>
      <div className="flex h-10 max-w-full items-center gap-6 overflow-hidden border-b border-seam">
        {TAB_NAMES.map((width) => <SkeletonBar key={width} className={width} />)}
      </div>
    </div>
  );
}

/**
 * The dashboard while it loads: the breadcrumb where the sidebar does not say it, the title, filters and the tab
 * strip on its seam, then the board's cells in the organization's shape (tabs.md, "Dashboard loading").
 * It is the content's own box, so nothing moves when the data arrives.
 */
export function DashboardSkeleton() {
  const layout = useBoardLayout();
  const { columnShown } = useShell();
  const arranging = useMatch('/dashboards/:id/arrange') !== null;
  const offPhone = arranging ? 'max-phone:hidden' : '';
  return (
    <div className={arranging ? ARRANGE_COLUMNS : 'contents'}>
      <div role="status" aria-label={t('state.loading')} aria-busy="true" className={pageBox(layout)}>
        <div className={layout === 'spaced' ? ON_GROUND : ''}>
          <SkeletonBar className={`mb-3 w-40 max-phone:my-5 ${columnShown ? 'hidden max-phone:block' : ''}`} />
          <div className="flex min-h-10 items-center">
            <SkeletonBar className="h-8 w-1/3" />
          </div>
          <div className={offPhone}>
            <SkeletonBar className="mt-3 h-12 phone:hidden" />
            <Controls />
          </div>
        </div>
        <div className={`${boardClass(layout)} ${offPhone}`}>
          {CELLS.map((span, index) => (
            <div key={index} className={`flex flex-col gap-3 bg-panel ${cellRoom(layout)} ${cellFrame(layout)} ${span}`}>
              <SkeletonBar className="w-2/5" />
              <SkeletonBar className="h-full min-h-0 flex-1" />
            </div>
          ))}
        </div>
      </div>
      {arranging && <MapShape />}
    </div>
  );
}
