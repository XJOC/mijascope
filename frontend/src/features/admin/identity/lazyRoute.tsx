import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../../workspace/PageSkeleton';


// An admin sets the identity once in a while, and the screen brings the colour maths: its own chunk.
const IdentityPage = lazy(() => import('./IdentityPage').then((module) => ({ default: module.IdentityPage })));

export function LazyIdentityPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <IdentityPage />
    </Suspense>
  );
}
