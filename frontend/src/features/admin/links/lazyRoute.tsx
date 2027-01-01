import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../../workspace/PageSkeleton';


// The list is read by admins now and then, so it stays out of the first bundle.
const PublicLinksPage = lazy(() => import('./PublicLinksPage').then((module) => ({ default: module.PublicLinksPage })));

export function LazyPublicLinksPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PublicLinksPage />
    </Suspense>
  );
}
