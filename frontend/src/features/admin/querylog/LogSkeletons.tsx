import { SkeletonBar } from '../../../components/Skeleton';
import { t } from '../../../i18n';
import { CARD_COLUMNS } from './listRows';

const WIDTHS = ['w-3/4', 'w-1/2', 'w-4/5', 'w-3/5', 'w-2/3'] as const;

/** Rows in the card table's own shape: a title and a path, a state, a strip, two figures. */
export function ListSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label={t('state.loading')}>
      <div className="flex min-h-field items-center border-b border-seam bg-group-row px-3">
        <SkeletonBar className="w-30" />
      </div>
      {Array.from({ length: 9 }, (_, index) => (
        <div key={index} className={`grid min-h-14 items-center gap-y-2 border-b border-grid px-3 py-2 ${CARD_COLUMNS} @max-[640px]:grid-cols-1`}>
          <span className="flex flex-col gap-1.5 pe-3">
            <SkeletonBar className={WIDTHS[index % WIDTHS.length] ?? ''} />
            <SkeletonBar className="h-2.5 w-1/3" />
          </span>
          <SkeletonBar className="w-20 @max-[640px]:hidden" />
          <SkeletonBar className="h-5 w-40 @max-[640px]:w-full" />
          <SkeletonBar className="w-8 justify-self-end @max-[640px]:hidden" />
          <SkeletonBar className="w-10 justify-self-end @max-[640px]:hidden" />
        </div>
      ))}
    </div>
  );
}

export function InspectorSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-4">
      <span className="flex flex-col gap-2.5">
        <SkeletonBar className="h-4 w-3/5" />
        <SkeletonBar className="h-2.5 w-4/5" />
      </span>
      <SkeletonBar className="w-2/5" />
      <SkeletonBar className="h-20 w-full" />
      <SkeletonBar className="w-11/12" />
      <SkeletonBar className="w-3/4" />
      <SkeletonBar className="w-4/5" />
    </div>
  );
}
