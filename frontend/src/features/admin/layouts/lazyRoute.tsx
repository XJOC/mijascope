import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../../workspace/PageSkeleton';


const Page = lazy(() => import('./MetabaseLayoutsPage'));

export function LazyMetabaseLayoutsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  );
}
