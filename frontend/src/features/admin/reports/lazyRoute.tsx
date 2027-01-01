import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../../workspace/PageSkeleton';


// Read by admins now and then, so these screens stay out of the first bundle.
const ReportsPage = lazy(() => import('./ReportsPage').then((module) => ({ default: module.ReportsPage })));
const ReportMessagePage = lazy(() => import('./ReportMessagePage').then((module) => ({ default: module.ReportMessagePage })));
const ReportEditorRoute = lazy(() => import('./ReportEditorPage').then((module) => ({ default: module.ReportEditorRoute })));

export function LazyReportsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ReportsPage />
    </Suspense>
  );
}

/** `/settings/reports/new` and `/settings/reports/:id/edit`: the heaviest of the report screens, its own chunk. */
export function LazyReportEditorPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ReportEditorRoute />
    </Suspense>
  );
}

/** The email on its own: today's, or one send's as it arrived. */
export function LazyReportMessagePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ReportMessagePage />
    </Suspense>
  );
}
