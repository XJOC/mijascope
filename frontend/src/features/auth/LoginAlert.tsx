import { useEffect, useState } from 'react';

import { ApiError } from '../../api/client';
import { codeMessage, errorMessage } from '../../api/errors';
import { plural, t } from '../../i18n';
import { AlertBlock } from './authUi';
import { formatCountdown, minutesLeft } from './passwordRules';

/** The seconds a 429 asks to wait, or null for any other failure. */
export function lockSeconds(error: unknown, fallback: number): number | null {
  if (error instanceof ApiError && error.status === 429) {
    return error.retryAfterSeconds ?? fallback;
  }
  return null;
}

interface LockAlertProps {
  seconds: number;
  onExpire: () => void;
}

/** Mounted once per lock, so its clock starts with the lock. */
export function LockAlert({ seconds, onExpire }: LockAlertProps) {
  const [deadline] = useState(() => Date.now() + seconds * 1000);
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const remaining = Math.ceil((deadline - Date.now()) / 1000);
      if (remaining <= 0) {
        window.clearInterval(timer);
        onExpire();
      } else {
        setLeft(remaining);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadline, onExpire]);

  const minutes = minutesLeft(seconds);
  return (
    <AlertBlock
      title={
        <>
          {t('login.locked')}{' '}
          <span aria-hidden="true" dir="ltr" className="inline-block font-figure font-medium">
            {formatCountdown(left)}
          </span>
          {/* Whole minutes, written once: the ticking clock is hidden so nothing re-announces each second. */}
          <span className="sr-only">{plural('login.minutes', minutes, String(minutes))}</span>
        </>
      }
      hint={t('login.locked_hint')}
    />
  );
}

/** Whoever runs the server needs the exact line to set. One press selects it: a page without https has no copy button. */
function PublicUrlHint() {
  const { origin, protocol } = window.location;
  return (
    <>
      {t('auth.public_url_hint')}
      {/* A line too long for the card breaks after the "=" first, and inside the address only if that is not enough. */}
      <bdi dir="ltr" className="my-1.5 block rounded-sm bg-panel-2 px-2.5 py-2 font-mono text-code text-ink select-all wrap-anywhere">
        PUBLIC_URL=<wbr />
        {origin}
      </bdi>
      {protocol === 'http:' && t('auth.https_hint')}
    </>
  );
}

/** What the setup and sign-in forms say the same way when a request fails. */
export function RequestAlert({ error }: { error: unknown }) {
  switch (error instanceof ApiError ? error.code : null) {
    case 'server_busy':
      return <AlertBlock title={t('auth.busy')} hint={t('auth.busy_hint')} />;
    case 'origin_not_allowed':
      return <AlertBlock title={errorMessage(error)} hint={t('auth.origin_hint')} />;
    case 'public_url_not_set':
      return <AlertBlock title={errorMessage(error)} hint={<PublicUrlHint />} />;
    default:
      return <AlertBlock title={errorMessage(error)} />;
  }
}

/** Why neither form can open: the server refuses this address, or gives no answer to use. */
export function LoadAlert({ error }: { error: unknown }) {
  if (error instanceof ApiError && error.code === 'public_url_not_set') {
    return <RequestAlert error={error} />;
  }
  return <AlertBlock title={t('auth.load_error')} hint={t('auth.load_error_hint')} />;
}

interface LoginAlertProps {
  failure: unknown;
  /** Seconds of the running lock, or null when the button is free. */
  lockedFor: number | null;
  providerError: string | null;
  onExpire: () => void;
}

/** The one place a sign-in problem is said. */
export function LoginAlert({ failure, lockedFor, providerError, onExpire }: LoginAlertProps) {
  if (lockedFor !== null) {
    return <LockAlert seconds={lockedFor} onExpire={onExpire} />;
  }
  if (failure instanceof ApiError && failure.status === 401) {
    return <AlertBlock title={t('login.wrong')} hint={t('login.wrong_hint')} />;
  }
  if (failure !== null && !(failure instanceof ApiError && failure.status === 429)) {
    return <RequestAlert error={failure} />;
  }
  return providerError === null || failure !== null ? null : <AlertBlock title={codeMessage(providerError)} />;
}
