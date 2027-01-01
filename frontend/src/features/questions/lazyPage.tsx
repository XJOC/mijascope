import { lazy, Suspense } from 'react';
import { PageSkeleton } from '../workspace/PageSkeleton';


// The question's page loads when it is opened. This file is the only part of it in the first bundle.
const QuestionPage = lazy(() => import('./QuestionPage').then((module) => ({ default: module.QuestionPage })));

export function LazyQuestionPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <QuestionPage />
    </Suspense>
  );
}
