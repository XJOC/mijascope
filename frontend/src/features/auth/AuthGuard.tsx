import { Activity, useSyncExternalStore } from 'react';

import { isUnauthenticated } from '../../api/errors';
import { accessDenied, accessKey, subscribeAccess } from '../../api/session';
import { AppLayout } from '../../components/AppLayout';
import { buttonClass } from '../../components/Button';
import { ErrorState, RECOVERY_ACTION } from '../../components/ErrorState';
import { t } from '../../i18n';
import { AppSkeleton } from '../workspace/AppSkeleton';
import { useMe } from './useMe';
import { useReturnCheck } from './useReturnCheck';

export function AuthGuard() {
  const me = useMe(true);
  const back = useReturnCheck();
  const denied = useSyncExternalStore(subscribeAccess, accessDenied, accessDenied);

  if (denied) {
    return (
      <main className="px-6 pt-4.5">
        <p role="alert" className="mb-3">{t('errors.forbidden')}</p>
        <a href="/" className={`${buttonClass()} ${RECOVERY_ACTION}`}>{t('action.home')}</a>
      </main>
    );
  }
  const checking = me.fetchStatus !== 'idle';
  const covered = back.cover !== null || checking;
  const error = back.cover === null ? (checking ? null : me.error) : back.cover.error;
  // A session that ended leaves for the sign-in page; an error in between would only flash.
  const failed = error !== null && !isUnauthenticated(error);
  return (
    <>
      {me.isSuccess && (
        <Activity mode={covered ? 'hidden' : 'visible'} key={accessKey(me.data)}>
          <AppLayout user={me.data} />
        </Activity>
      )}
      {(!me.isSuccess || covered) && (failed ? (
        <main className="px-6 pt-4.5">
          <ErrorState error={error} onRetry={back.cover === null ? () => void me.refetch() : back.retry} />
        </main>
      ) : <AppSkeleton />)}
    </>
  );
}
