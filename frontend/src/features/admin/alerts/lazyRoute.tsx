import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../../workspace/PageSkeleton';


// The alerts screens are read by admins now and then, so they stay out of the first bundle.
const AlertsPage = lazy(() => import('./AlertsPage').then((module) => ({ default: module.AlertsPage })));
const AlertMessagePage = lazy(() => import('./AlertMessagePage').then((module) => ({ default: module.AlertMessagePage })));
const AlertEditorRoute = lazy(() => import('./AlertEditorPage').then((module) => ({ default: module.AlertEditorRoute })));

export function LazyAlertsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AlertsPage />
    </Suspense>
  );
}

/** `/settings/alerts/new` and `/settings/alerts/:id/edit`: the editor is the heaviest of the alerts screens, so it is its own chunk. */
export function LazyAlertEditorPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AlertEditorRoute />
    </Suspense>
  );
}

/** `/settings/alerts/:id/message`: the email on its own. */
export function LazyAlertMessagePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AlertMessagePage />
    </Suspense>
  );
}
