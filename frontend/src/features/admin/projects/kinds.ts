import type { SourceKind } from '../../../api/types';
import type { MessageKey } from '../../../i18n';

/** What the form says and asks for one kind of database, where the kinds differ. */
interface KindFields {
  label: MessageKey;
  /** Where its servers listen. A kind without a port is reached through a variable alone. */
  port: string | null;
  /** Under the choice of method: how the screen connects, or why it cannot. */
  note: MessageKey;
  /** What the variable holds. */
  urlHint: MessageKey;
}

export const KINDS: Record<SourceKind, KindFields> = {
  mysql: { label: 'projects.kind_mysql', port: '3306', note: 'projects.method_note', urlHint: 'projects.env_url_key_hint' },
  postgres: { label: 'projects.kind_postgres', port: null, note: 'projects.method_screen_postgres', urlHint: 'projects.env_url_key_hint' },
  sqlite: { label: 'projects.kind_sqlite', port: null, note: 'projects.method_screen_sqlite', urlHint: 'projects.env_url_key_hint_sqlite' },
  clickhouse: { label: 'projects.kind_clickhouse', port: '8123', note: 'projects.method_note_clickhouse', urlHint: 'projects.env_url_key_hint_clickhouse' },
};

/** The port of a kind until somebody writes another. */
export function usualPort(kind: SourceKind): string {
  return KINDS[kind].port ?? '';
}
