import { SkeletonBar } from '../../../components/Skeleton';
import { t } from '../../../i18n';
import { CELL_COLUMNS, useGridShape } from './grids';

/** The cells of the databases, each `marked` with its monogram, or of a database's tables, while they load. */
export function CellSkeletons({ count, marked = false }: { count: number; marked?: boolean }) {
  const { grid, cell } = useGridShape();
  return (
    <div role="status" aria-label={t('state.loading')} aria-busy="true" className={`${grid} ${CELL_COLUMNS}`}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={`${cell} flex gap-3 p-3.5 ${marked ? '' : 'min-h-24'}`}>
          {marked && <span className="size-control shrink-0 animate-pulse rounded-sm bg-skel" />}
          <span className="flex flex-1 flex-col gap-2 pt-1">
            <SkeletonBar className="w-3/5" />
            <SkeletonBar className="w-2/5" />
          </span>
        </div>
      ))}
    </div>
  );
}
