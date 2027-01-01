import { ON_GROUND, SkeletonBar } from '../../components/Skeleton';
import { useAppFrame } from './appFrame';
import { BrandMark } from './BrandMark';
import { readColumnHidden } from './columnPref';
import { PageSkeleton } from './PageSkeleton';
import { PlacesSkeleton } from './PlacesSkeleton';
import { ShellContext } from './shell';

/** The application before it is known who is signed in: its frame, and in it the shape of the page that was asked for. */
export function AppSkeleton() {
  const { full, shown, grid, page } = useAppFrame(readColumnHidden());
  return (
    <div className={grid}>
      {!full && (
        <div className={`${ON_GROUND} col-span-full flex items-center gap-3 bg-bg ps-3 pe-4 max-phone:sticky max-phone:top-0 max-phone:z-12 max-phone:min-h-13 max-phone:gap-2 max-phone:pe-2.5`}>
          <SkeletonBar className="mx-1 h-5 w-5 shrink-0 phone:hidden" />
          <BrandMark />
          <SkeletonBar className="mx-auto h-control w-[min(480px,40vw)] rounded-sm max-phone:hidden" />
          <SkeletonBar className="h-control w-23 rounded-sm max-phone:ms-auto max-phone:w-control" />
          <span className="size-control shrink-0 animate-pulse rounded-full bg-skel" />
        </div>
      )}
      {shown && (
        <div className={`${ON_GROUND} flex min-h-0 flex-col gap-4 overflow-hidden bg-bg px-2.5 pt-4.5 max-phone:hidden`}>
          <div className="flex min-h-control items-center gap-2 px-2">
            <SkeletonBar className="h-5 w-5 shrink-0" />
            <SkeletonBar className="w-1/3" />
          </div>
          <PlacesSkeleton />
        </div>
      )}
      <ShellContext value={{ columnShown: shown, showColumn: null }}>
        <main className={page}><PageSkeleton /></main>
      </ShellContext>
    </div>
  );
}
