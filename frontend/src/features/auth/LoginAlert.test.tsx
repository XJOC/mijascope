import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { LoginAlert, lockSeconds } from './LoginAlert';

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

function openedAt(address: string, error: unknown) {
  const { origin, protocol } = new URL(address);
  vi.stubGlobal('window', { location: { origin, protocol } });
  const markup = html(error);
  vi.unstubAllGlobals();
  return markup;
}

test('a server without PUBLIC_URL shows the exact line to set, and asks for https on an open connection', () => {
  const unset = new ApiError(403, 'public_url_not_set');
  const open = openedAt('http://nas.example:8080/login', unset);
  expect(open).toContain('PUBLIC_URL=http://nas.example:8080<');
  expect(open).toContain(t('auth.https_hint'));
  const encrypted = openedAt('https://bi.example.com/login', unset);
  expect(encrypted).toContain('PUBLIC_URL=https://bi.example.com<');
  expect(encrypted).not.toContain(t('auth.https_hint'));
});

test('a server with another PUBLIC_URL sends the reader there and offers no line to replace it', () => {
  const markup = openedAt('http://192.168.1.20:8080/login', new ApiError(403, 'origin_not_allowed'));
  expect(markup).toContain(t('auth.origin_hint'));
  expect(markup).not.toContain('192.168.1.20');
});

test('nothing shows before a try, and a provider error shows once', () => {
  expect(html(null)).toBe('');
  expect(html(null, null, 'user_not_allowed')).toContain('role="alert"');
  expect(html(new ApiError(401, null), null, 'user_not_allowed')).not.toContain('user_not_allowed');
});
