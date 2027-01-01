import { ON_GROUND, SkeletonBar } from '../../../components/Skeleton';
import { t } from '../../../i18n';

/** The shape of the screen while the identity is on its way. */
export function IdentityLoading() {
  return (
    <div role="status" aria-label={t('state.loading')} aria-busy="true" className="grid min-h-0 flex-1 grid-cols-[400px_minmax(0,1fr)] max-sheet:grid-cols-[360px_minmax(0,1fr)] max-phone:block">
      <div className="border-e border-seam bg-panel max-phone:border-e-0">
        {[0, 1, 2, 3, 4].map((step) => (
          <div key={step} className="flex items-center gap-3 border-b border-seam px-4 py-3.5">
            <span className="size-6 shrink-0 animate-pulse rounded-full bg-skel" />
            <span className="flex flex-1 flex-col gap-1.5">
              <SkeletonBar className="w-2/5" />
              <SkeletonBar className="h-2.5 w-3/5" />
            </span>
          </div>
        ))}
      </div>
      <div className={`${ON_GROUND} grid grid-cols-2 content-start gap-4 px-6 py-3.5 max-sheet:grid-cols-1 max-phone:hidden`}>
        {[0, 1].map((frame) => (
          <div key={frame} className="flex flex-col gap-2">
            <SkeletonBar className="h-2.5 w-1/5" />
            <SkeletonBar className="h-130 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}
