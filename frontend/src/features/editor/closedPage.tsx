import type { ReactNode } from 'react';
import { Link } from 'react-router';

import type { DashboardView } from '../../api/types';
import { t } from '../../i18n';
import { AdminPage } from '../admin/AdminPage';
import { NotBuilder } from '../admin/AdminGuard';
import { NEW_PROJECT_STATE } from '../browse/editing';
import { LockLine } from '../dashboards/Lock';

interface ClosedByLockProps {
  title: string;
  reason: string;
  back: { to: string; label: string };
}

/** An editor closed by a lock: the sentence, and the way back to what it would have changed. */
export function ClosedByLock({ title, reason, back }: ClosedByLockProps) {
  return (
    <AdminPage title={title}>
      <LockLine>{reason}</LockLine>
      <Link to={back.to} className="text-control text-accent-text">
        {back.label}
      </Link>
    </AdminPage>
  );
}

export function LockedPage({ dashboard, reason }: { dashboard: Pick<DashboardView, 'id' | 'title'>; reason: string }) {
  return <ClosedByLock title={dashboard.title} reason={reason} back={{ to: `/dashboards/${String(dashboard.id)}`, label: t('rows.back') }} />;
}

/** No folder to save a new question in: an admin makes the first project, and anyone else builds nowhere. */
export function NoFolder({ admin }: { admin: boolean }) {
  if (!admin) {
    return <NotBuilder />;
  }
  return (
    <AdminPage title={t('question.new_title')}>
      <div className="rounded-sheet bg-panel px-4.5 py-5 text-control text-ink-2">
        <p>{t('question.no_project')}</p>
        <Link to="/" state={NEW_PROJECT_STATE} className="mt-2 inline-block text-label text-accent-text">
          {t('browse.new_project')}
        </Link>
      </div>
    </AdminPage>
  );
}

/** What an editor shows in place of itself when the server says this person changes nothing here; else null. */
export function closedPage(dashboard: DashboardView): ReactNode {
  if (!dashboard.can_build) {
    return <NotBuilder />;
  }
  return dashboard.lock === null ? null : <LockedPage dashboard={dashboard} reason={t('lock.dashboard')} />;
}
