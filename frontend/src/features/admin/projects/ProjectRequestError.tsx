import { ApiError } from '../../../api/client';
import { errorMessage } from '../../../api/errors';
import type { SourceKind } from '../../../api/types';
import { t, type MessageKey } from '../../../i18n';
import { KINDS } from './kinds';

/** A missing or changed `SECRET_KEY` is the admin's to fix, so these say what to do, not only what failed. */
const SECRET_KEY_ACTIONS: Record<string, MessageKey> = {
  secret_key_missing: 'projects.secret_key_missing',
  secret_key_mismatch: 'projects.secret_key_mismatch',
};


function actionText(error: unknown, actions: Record<string, MessageKey>): string {
  const action = error instanceof ApiError && error.code !== null ? actions[error.code] : undefined;
  return action === undefined ? errorMessage(error) : t(action);
}

/**
 * Why a connection test failed, said to the one who can put it right: by where the address comes from, the fields on the
 * screen or a variable on the server, and by what this kind of database asks for.
 */
export function testFailure(error: unknown, kind: SourceKind, fromScreen: boolean): string {
  return actionText(error, {
    ...SECRET_KEY_ACTIONS,
    source_unavailable: KINDS[kind].check[fromScreen ? 'screen' : 'env'],
    source_not_configured: fromScreen ? 'projects.password_missing_hint' : 'projects.variable_missing',
  });
}

/** The answer of a failed project request; every failure the admin cannot act on goes through the shared message table. */
export function ProjectRequestError({ error }: { error: unknown }) {
  if (error === null || error === undefined) {
    return null;
  }
  return (
    <span role="alert" className="text-control text-down">
      {actionText(error, SECRET_KEY_ACTIONS)}
    </span>
  );
}
