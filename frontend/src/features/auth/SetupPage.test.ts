import { afterEach, expect, test, vi } from 'vitest';

import { t } from '../../i18n';
import { createFirstAccount } from './SetupPage';

const account = { email: 'a@example.com', name: 'Amal', password: 'a long password' };
const me = { id: 1, email: account.email, name: account.name, role: 'admin' };

/** Answers each request in turn, and gives back what was sent. */
function stubFetch(...replies: Response[]) {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => Promise.resolve(replies.shift() ?? new Response(null, { status: 500 })));
  vi.stubGlobal('fetch', fetch);
  return () => fetch.mock.calls.map(([url, init]) => [init.method, url, JSON.parse(init.body as string) as unknown]);
}

afterEach(() => vi.unstubAllGlobals());

test('the first account comes with a project to save in', async () => {
  const sent = stubFetch(Response.json(me, { status: 201 }), Response.json({ id: 1 }, { status: 201 }));
  expect(await createFirstAccount(account)).toEqual(me);
  expect(sent()).toEqual([
    ['POST', '/api/v1/auth/setup', account],
    ['POST', '/api/v1/admin/folders', { parent_id: null, name: t('setup.first_project'), sort_order: 0 }],
  ]);
});

test('a project that could not be made does not hold the account back', async () => {
  stubFetch(Response.json(me, { status: 201 }), new Response(null, { status: 503 }));
  expect(await createFirstAccount(account)).toEqual(me);
});

test('an account that was refused leaves no project behind', async () => {
  const sent = stubFetch(new Response(null, { status: 404 }));
  await expect(createFirstAccount(account)).rejects.toThrow();
  expect(sent()).toHaveLength(1);
});
