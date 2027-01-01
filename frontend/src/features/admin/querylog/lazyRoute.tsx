import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../../workspace/PageSkeleton';


// An admin reads the log now and then, so it stays out of the first bundle.
const QueryLogPage = lazy(() => import('./QueryLogPage').then((module) => ({ default: module.QueryLogPage })));

export function LazyQueryLogPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <QueryLogPage />
    </Suspense>
  );
}
