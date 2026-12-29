import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { LoadAlert, LoginAlert, RequestAlert, lockSeconds } from './LoginAlert';

const noop = () => undefined;

function html(failure: unknown, lockedFor: number | null = null, providerError: string | null = null) {
  return renderToStaticMarkup(<LoginAlert failure={failure} lockedFor={lockedFor} providerError={providerError} onExpire={noop} />);
}

test('a 429 locks for the header seconds, or the whole window without one', () => {
  expect(lockSeconds(new ApiError(429, 'too_many_attempts', 120), 900)).toBe(120);
  expect(lockSeconds(new ApiError(429, 'too_many_attempts'), 900)).toBe(900);
  expect(lockSeconds(new ApiError(401, 'invalid_credentials'), 900)).toBeNull();
  expect(lockSeconds(new TypeError('Failed to fetch'), 900)).toBeNull();
});

test('every wrong-credentials case shows the same one alert', () => {
  expect(html(new ApiError(401, 'invalid_credentials'))).toContain('role="alert"');
  expect(html(new ApiError(401, 'invalid_credentials'))).toBe(html(new ApiError(401, null)));
});

test('a lock shows a mm:ss clock hidden from readers, and minutes for readers once', () => {
  const markup = html(new ApiError(429, 'too_many_attempts', 900), 900);
  expect(markup).toContain('aria-hidden="true"');
  expect(markup).toContain('15:00');
  expect(markup).toContain('sr-only');
});

function openedAt(address: string, alert: ReactNode) {
  const { origin, protocol } = new URL(address);
  vi.stubGlobal('window', { location: { origin, protocol } });
  const markup = renderToStaticMarkup(alert);
  vi.unstubAllGlobals();
  return markup;
}

const unset = new ApiError(403, 'public_url_not_set');

test('a server without PUBLIC_URL shows the exact line to set, before the form and after a try', () => {
  for (const alert of [<LoadAlert error={unset} />, <RequestAlert error={unset} />]) {
    const markup = openedAt('http://nas.example:8080/login', alert);
    expect(markup.match(/role="alert"/g)).toHaveLength(1);
    expect(markup).toContain('>PUBLIC_URL=<wbr/>http://nas.example:8080<');
  }
});

test('it asks for https on an open connection only', () => {
  expect(openedAt('http://nas.example:8080/login', <LoadAlert error={unset} />)).toContain(t('auth.https_hint'));
  expect(openedAt('https://bi.example.com/login', <LoadAlert error={unset} />)).not.toContain(t('auth.https_hint'));
});

test('any other failure to load says there was no answer', () => {
  for (const error of [new TypeError('Failed to fetch'), new ApiError(403, 'origin_not_allowed')]) {
    expect(renderToStaticMarkup(<LoadAlert error={error} />)).toContain(t('auth.load_error'));
  }
});

test('a server with another PUBLIC_URL sends the reader there and offers no line to replace it', () => {
  const markup = openedAt('http://192.168.1.20:8080/login', <RequestAlert error={new ApiError(403, 'origin_not_allowed')} />);
  expect(markup).toContain(t('auth.origin_hint'));
  expect(markup).not.toContain('192.168.1.20');
});

test('nothing shows before a try, and a provider error shows once', () => {
  expect(html(null)).toBe('');
  expect(html(null, null, 'user_not_allowed')).toContain('role="alert"');
  expect(html(new ApiError(401, null), null, 'user_not_allowed')).not.toContain('user_not_allowed');
});
