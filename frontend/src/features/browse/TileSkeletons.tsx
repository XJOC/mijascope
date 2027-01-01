import { SkeletonBar } from '../../components/Skeleton';
import { t } from '../../i18n';
import { useGridShape } from '../workspace/data/grids';
import { MAP_COLUMNS } from './spans';

function TileSkeleton({ cell }: { cell: string }) {
  return (
    <li className={`${cell} flex flex-col gap-3 p-3.5 max-phone:flex-row max-phone:items-center`}>
      <span className="block aspect-[5/2] animate-pulse rounded-sm bg-skel max-phone:w-24 max-phone:shrink-0" />
      <span className="flex flex-1 flex-col gap-3">
        <SkeletonBar className="w-3/5" />
        <SkeletonBar className="w-2/5" />
      </span>
    </li>
  );
}

/** Tiles' shape while the tree loads. */
export function TileSkeletons({ count, className = MAP_COLUMNS }: { count: number; className?: string }) {
  const { grid, cell } = useGridShape();
  return (
    <div role="status" aria-label={t('state.loading')} aria-busy="true">
      <ul className={`${grid} ${className}`}>
        {Array.from({ length: count }, (_, index) => (
          <TileSkeleton key={index} cell={cell} />
        ))}
      </ul>
    </div>
  );
}
