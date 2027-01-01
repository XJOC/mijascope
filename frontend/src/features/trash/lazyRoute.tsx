import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../workspace/PageSkeleton';


const TrashPage = lazy(() => import('./TrashPage').then((module) => ({ default: module.TrashPage })));

export function LazyTrashPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TrashPage />
    </Suspense>
  );
}
