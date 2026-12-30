import type { SourceKind } from '../../../api/types';
import type { MessageKey } from '../../../i18n';
import { isCatalogSchema, isHeaderText, parsePositiveInt } from '../validate';

/** A check that the server makes too, and what is said of a text that fails it. */
interface Rule {
  holds: (text: string) => boolean;
  error: MessageKey;
}

/** What the form says and asks for one kind of database, where the kinds differ. */
interface KindFields {
  label: MessageKey;
  /** Where its servers listen. A kind without a port is reached through a variable alone. */
  port: string | null;
  /** Under the choice of method: how the screen connects, or why it cannot. */
  note: MessageKey;
  /** What the variable holds. */
  urlHint: MessageKey;
  /** What its own name is called. Null for SQLite: every file has one database, called main, so the form does not ask. */
  dbName: { label: MessageKey; hint?: MessageKey; rule?: Rule } | null;
  userRule?: Rule;
  /** What to look at when it does not answer, by where its address comes from. */
  check: { screen: MessageKey; env: MessageKey };
  /** The same when there was nothing to ask: no address that can be used, or no password for it. */
  unset: { screen: MessageKey; env: MessageKey };
  /** The ports that a password is sent on, for a kind that runs without one. The others need one, on any port. */
  passwordPorts?: readonly number[];
}

const NAMED = { label: 'projects.db_name' } as const;
const FAILURES = {
  check: { screen: 'projects.check_address', env: 'projects.check_variable' },
  unset: { screen: 'projects.password_missing_hint', env: 'projects.variable_missing' },
} as const;

/** Starburst is built on Trino, which was Presto once: all three are reached in the same way. */
const TRINO: Omit<KindFields, 'label'> = {
  port: '8080',
  note: 'projects.method_note_trino',
  urlHint: 'projects.env_url_key_hint_https',
  dbName: {
    label: 'projects.db_name_trino',
    hint: 'projects.db_name_hint_trino',
    rule: { holds: isCatalogSchema, error: 'projects.db_name_invalid_trino' },
  },
  userRule: { holds: isHeaderText, error: 'projects.user_invalid_trino' },
  check: { screen: 'projects.check_address_trino', env: 'projects.check_variable_trino' },
  unset: { screen: 'projects.check_address_trino', env: 'projects.variable_unusable_trino' },
  // Those that connect over HTTPS, as `SourceKind::takes_password` in bi-engine has it.
  passwordPorts: [443, 8443],
};

export const KINDS: Record<SourceKind, KindFields> = {
  mysql: { label: 'projects.kind_mysql', port: '3306', note: 'projects.method_note', urlHint: 'projects.env_url_key_hint', dbName: NAMED, ...FAILURES },
  postgres: {
    label: 'projects.kind_postgres',
    port: null,
    note: 'projects.method_screen_postgres',
    urlHint: 'projects.env_url_key_hint',
    // The connection URL names the database, so this field is a schema there.
    dbName: { label: 'projects.db_name_postgres', hint: 'projects.db_name_hint_postgres' },
    ...FAILURES,
  },
  sqlite: {
    label: 'projects.kind_sqlite',
    port: null,
    note: 'projects.method_screen_sqlite',
    urlHint: 'projects.env_url_key_hint_sqlite',
    dbName: null,
    ...FAILURES,
  },
  clickhouse: {
    label: 'projects.kind_clickhouse',
    port: '8123',
    note: 'projects.method_note_clickhouse',
    urlHint: 'projects.env_url_key_hint_https',
    dbName: NAMED,
    ...FAILURES,
  },
  trino: { label: 'projects.kind_trino', ...TRINO },
  presto: { label: 'projects.kind_presto', ...TRINO },
};

/** The port of a kind until somebody writes another. */
export function usualPort(kind: SourceKind): string {
  return KINDS[kind].port ?? '';
}

/** Whether a database of this kind does not run until it has a password. */
export function needsPassword(kind: SourceKind): boolean {
  return KINDS[kind].passwordPorts === undefined;
}

/** Whether a password is sent, and so saved, for a database of this kind on the port as it is typed. */
export function takesPassword(kind: SourceKind, port: string): boolean {
  const { passwordPorts } = KINDS[kind];
  return passwordPorts === undefined || passwordPorts.includes(parsePositiveInt(port) ?? 0);
}
