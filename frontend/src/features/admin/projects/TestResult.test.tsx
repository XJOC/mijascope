import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { ApiError } from '../../../api/client';
import type { SourceKind } from '../../../api/types';
import { t } from '../../../i18n';
import { TestResult, type TestAfter } from './TestResult';

type Shown = Parameters<typeof TestResult>[0]['test'];

const running = (variables: TestAfter): Shown => ({ variables, isPending: true, isSuccess: false, error: null });
const passed = (variables: TestAfter): Shown => ({ variables, isPending: false, isSuccess: true, error: null });
const failed = (variables: TestAfter, code: string): Shown => ({ variables, isPending: false, isSuccess: false, error: new ApiError(503, code) });
const connection = { host: 'db.example.com', port: 3307, user: 'reader', has_password: true };
const render = (shown: Shown, fromScreen = true, kind: SourceKind = 'mysql') =>
  renderToStaticMarkup(<TestResult test={shown} project={{ kind, connection: fromScreen ? connection : null }} />);

test('nothing is said before the first test', () => {
  expect(render({ variables: undefined, isPending: false, isSuccess: false, error: null })).toBe('');
});

test('a test that follows a save or an addition says that one happened, whatever the connection does', () => {
  expect(render(running('save'))).toContain(t('projects.saved_testing'));
  expect(render(passed('save'))).toContain(t('projects.saved_ok'));
  expect(render(failed('save', 'source_unavailable'))).toContain(t('projects.saved_failed'));
  expect(render(running('add'))).toContain(t('projects.added_testing'));
  expect(render(passed('add'))).toContain(t('projects.added_ok'));
  expect(render(failed('add', 'source_unavailable'))).toContain(t('projects.added_failed'));
});

test('a failure says what the admin can put right, by where the address comes from', () => {
  expect(render(failed('press', 'source_unavailable'))).toContain(t('projects.check_address'));
  expect(render(failed('press', 'source_unavailable'), false)).toContain(t('projects.check_variable'));
  expect(render(failed('press', 'source_not_configured'))).toContain(t('projects.password_missing_hint'));
  expect(render(failed('press', 'source_not_configured'), false)).toContain(t('projects.variable_missing'));
  expect(render(failed('press', 'secret_key_missing'))).toContain('SECRET_KEY');
  expect(render(failed('press', 'server_busy'))).toContain(t('errors.server_busy'));
});

test('where the database is a catalog and a schema, those are looked at too', () => {
  for (const kind of ['trino', 'presto'] as const) {
    expect(render(failed('press', 'source_unavailable'), true, kind)).toContain(t('projects.check_address_trino'));
    expect(render(failed('press', 'source_unavailable'), false, kind)).toContain(t('projects.check_variable_trino'));
    // It needs no password, so what is wrong is the address, or a password that would go without encryption.
    expect(render(failed('press', 'source_not_configured'), true, kind)).toContain(t('projects.check_address_trino'));
    expect(render(failed('press', 'source_not_configured'), false, kind)).toContain(t('projects.variable_unusable_trino'));
  }
});
