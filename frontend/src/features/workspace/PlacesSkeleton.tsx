import { ON_GROUND, SkeletonBar } from '../../components/Skeleton';
import { t } from '../../i18n';

const ROWS = ['w-2/5', 'w-3/5', 'w-1/2', 'w-2/3', 'w-2/5', 'w-1/2'] as const;

/** The sidebar's places while the tree loads, each on a row of its own height. */
export function PlacesSkeleton() {
  return (
    <div role="status" aria-label={t('state.loading')} aria-busy="true" className={ON_GROUND}>
      {ROWS.map((width, row) => (
        <div key={row} className="flex min-h-control items-center gap-2 px-2">
          <SkeletonBar className="h-5 w-5 shrink-0" />
          <SkeletonBar className={width} />
        </div>
      ))}
    </div>
  );
}
