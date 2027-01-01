import { lazy, Suspense } from 'react';

import { t } from '../../i18n';
import { ErrorBoundary, FailureNotice } from './ErrorBoundary';
import { PagePadding } from './PagePadding';
import { PageSkeleton } from '../workspace/PageSkeleton';

// The rows page loads when a click opens it, so a viewer who never clicks a mark never downloads it.
const RowsPage = lazy(() => import('./rows/RowsPage').then((module) => ({ default: module.RowsPage })));

export function LazyRowsPage() {
  return (
    <ErrorBoundary
      fallback={() => (
        <PagePadding>
          <FailureNotice message={t('dashboard.load_failed')} onRetry={() => window.location.reload()} />
        </PagePadding>
      )}
    >
      <Suspense fallback={<PageSkeleton />}>
        <RowsPage />
      </Suspense>
    </ErrorBoundary>
  );
}
