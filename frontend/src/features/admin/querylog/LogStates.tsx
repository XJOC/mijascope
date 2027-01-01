import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { canRetry, errorMessage } from '../../../api/errors';
import { Button, buttonClass } from '../../../components/Button';
import { Icon } from '../../../components/icons';
import { t } from '../../../i18n';
import { fill } from '../../dashboards/drill';
import type { LogView } from './logView';
import { hasFilters } from './logView';
import { Figures } from './marks';

function Message({ title, alert = false, actions, children }: { title: ReactNode; alert?: boolean; actions: ReactNode; children: ReactNode }) {
  return (
    <div role={alert ? 'alert' : undefined} className="flex max-w-[64ch] flex-col items-start gap-2.5 px-6 py-12 max-phone:px-3.5 max-phone:py-8">
      <h2 className="text-title font-semibold">{title}</h2>
      <div className="flex flex-col gap-1.5 text-control text-ink-2 text-pretty">{children}</div>
      <div className="mt-1 flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

/** A log that has never held a run: what will be recorded, and how to make the first one. */
export function NewLog() {
  const steps = ['querylog.new_step_database', 'querylog.new_step_dashboard', 'querylog.new_step_return'] as const;
  return (
    <Message
      title={t('querylog.new_title')}
      actions={
        <>
          <Link to="/settings/databases/new" className={`${buttonClass('primary')} no-underline`}>
            {t('querylog.add_database')}
          </Link>
          <Link to="/" className={`${buttonClass()} no-underline`}>
            {t('querylog.open_dashboards')}
          </Link>
        </>
      }
    >
      <p>
        <Figures text={t('querylog.new_text')} />
      </p>
      <ol className="mt-0.5 flex flex-col gap-1">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-2.5">
            <span className="font-figure text-figure-small text-muted">{index + 1}</span>
            {t(step)}
          </li>
        ))}
      </ol>
    </Message>
  );
}

/** Nothing under these filters in this period, with the two ways out. */
export function NoRuns({ view, onClear, onLongest }: { view: LogView; onClear: () => void; onLongest: () => void }) {
  const filtered = hasFilters(view);
  const longer = view.period !== '90d';
  const hint = longer ? (filtered ? 'querylog.none_hint_both' : 'querylog.none_hint_longer') : 'querylog.none_hint_filters';
  return (
    <Message
      title={<Figures text={fill(t(filtered ? 'querylog.none_filtered' : 'querylog.none_plain'), { scope: t(`querylog.scope.${view.period}`) })} />}
      actions={
        <>
          {filtered && <Button onClick={onClear}>{t('querylog.clear')}</Button>}
          {longer && <Button onClick={onLongest}>{t('querylog.last_90')}</Button>}
        </>
      }
    >
      <p>
        <Figures text={t(hint)} />
      </p>
    </Message>
  );
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const title = <span className="flex items-center gap-2"><Icon name="warn" className="text-down" />{t('querylog.error_title')}</span>;
  return (
    <Message alert title={title} actions={canRetry(error) ? <Button onClick={onRetry}>{t('action.retry')}</Button> : null}>
      <p>{errorMessage(error)}</p>
    </Message>
  );
}
