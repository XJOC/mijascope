import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

import type { BuilderDef } from '../../api/builder';
import type { SourceKind, WorkspaceDatabase } from '../../api/types';
import { emptyDef, withTable } from '../builder/defOps';
import { DIALECTS } from '../builder/dialect';
import { generateSql } from '../builder/generate';
import { bareDef } from '../builder/testDefs';
import { shopSchema } from '../builder/testSchema';
import { mount } from '../dashboards/linkedFixtures';
import { useCardDraft, type DraftHost } from './useCardDraft';
import type { SavedContent } from './widgetInput';

// The SQL an older generator, an import or a seed stored: the same question, written differently.
const SAVED: SavedContent = {
  title: 'Orders',
  chart_type: 'table',
  sql_query: 'select * from orders',
  visual_config: { x: null, y: [], money: [] },
  rows_sql: null,
  width: 12,
  height: 2,
  project_id: 1,
  builder: withTable(emptyDef(), 'orders'),
};

const KINDS: SourceKind[] = ['mysql', 'postgres', 'sqlite'];
const DATABASES: WorkspaceDatabase[] = KINDS.map((kind, index) => ({ id: index + 1, name: kind, kind, is_active: true }));

function hostOf(saved: SavedContent): DraftHost {
  return { saved, databases: DATABASES, filters: [], backTo: '/', runPath: null, save: { run: () => undefined, pending: false, error: null } };
}

const ENTRY = { builder: false, table: null, needsDashboard: false };

function Probe({ access }: { access: 'admin' | 'uses' }) {
  const draft = useCardDraft(hostOf(SAVED), 1, ENTRY, access);
  return `${String(draft.dirty)} ${draft.status.note}`;
}

test('a saved question nobody touched opens as saved, whatever wrote its SQL', () => {
  for (const access of ['admin', 'uses'] as const) {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <Probe access={access} />
      </QueryClientProvider>,
    );
    expect(html.startsWith('false ')).toBe(true);
    expect(html).not.toContain('editor.note_dirty');
  }
});

const MONTHLY: BuilderDef = {
  ...bareDef(),
  breakdowns: [{ column: { table: 'orders', name: 'created_at' }, bucket: 'month', as: 'month' }],
  measures: [{ fn: 'count', as: 'orders' }],
};

function Moving({ def }: { def: BuilderDef }) {
  const draft = useCardDraft(hostOf({ ...SAVED, builder: def }), 1, ENTRY, 'admin');
  return (
    <>
      <button onClick={() => draft.setDatabase(3)}>To SQLite</button>
      <button onClick={() => void draft.builder.schema.refetch()}>Read again</button>
      <button onClick={draft.builder.detach}>Write SQL</button>
      <button onClick={draft.builder.reattach}>Back to the question</button>
      <code>{draft.form.project_id}</code>
      <pre>{draft.form.sql_query}</pre>
      <output>{draft.preview.result === null ? 'no answer' : 'answered'}</output>
      <kbd>{draft.preview.lastGood?.result.columns.join(' ')}</kbd>
      <samp>{draft.toSave() === null ? draft.status.note : 'can be saved'}</samp>
    </>
  );
}

async function opened(def: BuilderDef) {
  const page = await mount('', {}, () => <Moving def={def} />);
  return {
    page,
    shown: (tag: string) => page.host.find((node) => node.tagName === tag)[0]?.textContent,
    asked: (url: string) => page.requests.lastIndexOf(url),
  };
}

test('a question moved to another kind of database is written anew, and the old answer does not stand for the new one', async () => {
  const { page, shown, asked } = await opened(MONTHLY);
  const quiet = () => act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(shown('PRE')).toBe(generateSql(DIALECTS.mysql, MONTHLY).sql);

  await page.reply(asked('/api/v1/projects/1/schema'), Response.json(shopSchema()));
  await quiet();
  const preview = asked('POST /api/v1/projects/1/preview-sql');
  await page.reply(preview, Response.json({ columns: ['month', 'orders'], rows: [['2024-02-01', 8]], truncated: false }));
  expect(shown('OUTPUT')).toBe('answered');

  await page.press('To SQLite');
  expect(shown('PRE')).toBe(generateSql(DIALECTS.sqlite, MONTHLY).sql);
  expect(shown('OUTPUT')).toBe('no answer');
  // SQLite tells nothing of the size of its tables, so the question waits to be asked for.
  const tables = shopSchema().tables.map((table) => ({ ...table, approx_rows: null }));
  await page.reply(asked('/api/v1/projects/3/schema'), Response.json({ tables }));
  await quiet();
  expect(page.requests.filter((url) => typeof url === 'string' && url.startsWith('POST'))).toHaveLength(1);
  expect(shown('OUTPUT')).toBe('no answer');
});

test('a moved question is saved only once the tables it moved to are read', async () => {
  const { page, shown, asked } = await opened(MONTHLY);
  // Where it was saved it may be renamed and saved again, whatever its database says.
  expect(shown('SAMP')).toBe('can be saved');

  await page.press('To SQLite');
  expect(shown('SAMP')).toBe('builder.note_unread');
  await page.reply(asked('/api/v1/projects/3/schema'), Response.json({ code: 'source_unreachable' }, { status: 502 }));
  expect(shown('SAMP')).toBe('builder.note_unread');

  await page.press('Read again');
  await page.reply(asked('/api/v1/projects/3/schema'), Response.json({ tables: [] }));
  expect(shown('SAMP')).toBe('builder.note_broken');
});

test('an answer that comes after the question moved leaves no columns to draw by', async () => {
  const { page, shown, asked } = await opened(MONTHLY);
  await page.reply(asked('/api/v1/projects/1/schema'), Response.json(shopSchema()));
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  const running = asked('POST /api/v1/projects/1/preview-sql');
  await page.press('To SQLite');
  await page.reply(running, Response.json({ columns: ['month', 'orders'], rows: [['2024-02-01', 8]], truncated: false }));
  expect(shown('OUTPUT')).toBe('no answer');
  expect(shown('KBD')).toBe('');
});

test('a question left for SQL comes back on the database it was written for', async () => {
  // SQLite has no standard deviation: brought back there, the question would have no answer.
  const spread: BuilderDef = { ...MONTHLY, measures: [{ fn: 'stddev', column: { table: 'orders', name: 'total' }, as: 'spread' }] };
  const { page, shown, asked } = await opened(spread);
  await page.press('Write SQL');
  await page.press('To SQLite');
  expect(shown('CODE')).toBe('3');
  await page.reply(asked('POST /api/v1/projects/3/preview-sql'), Response.json({ columns: ['spread'], rows: [[8]], truncated: false }));
  expect(shown('OUTPUT')).toBe('answered');

  await page.press('Back to the question');
  expect(shown('CODE')).toBe('1');
  expect(shown('PRE')).toBe(generateSql(DIALECTS.mysql, spread).sql);
  expect(shown('OUTPUT')).toBe('no answer');
});
