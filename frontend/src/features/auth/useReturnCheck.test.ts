import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { queryClient as client } from '../../api/queryClient';
import { accessDenied } from '../../api/session';
import type { Me } from '../../api/types';
import { ME_QUERY_KEY } from './useMe';
import { followReturns, type Cover } from './useReturnCheck';

const me: Me = { id: 1, name: '', email: 'a@example.test', role: 'viewer', access_revision: 'one' };
const card = ['widgets', 2];
const replace = vi.fn();
const covers: (Cover | null)[] = [];
let view: EventTarget;
let stop: () => void;
let server: ReturnType<typeof vi.fn>;

const say = (type: string) => view.dispatchEvent(new Event(type));
const refuse = (status: number, code: string) => Response.json({ code }, { status });
function comeBack() {
  say('blur');
  say('focus');
}

beforeEach(() => {
  vi.useFakeTimers();
  covers.length = 0;
  replace.mockClear();
  view = Object.assign(new EventTarget(), { location: { replace, pathname: '/dashboards/3', search: '' } });
  server = vi.fn(async () => Response.json(me));
  vi.stubGlobal('window', view);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('fetch', server);
  client.setQueryData(ME_QUERY_KEY, me);
  client.setQueryData(card, 'an answer');
  stop = followReturns(client, (cover) => covers.push(cover));
});

afterEach(() => {
  stop();
  client.clear();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('leaving covers nothing and asks nothing', async () => {
  say('blur');
  await vi.runAllTimersAsync();
  expect(covers).toEqual([]);
  expect(server).not.toHaveBeenCalled();
});

test('the same person comes back to the same screen, and nobody who watches the session hears of the check', async () => {
  const heard = vi.fn();
  const quiet = client.getQueryCache().subscribe(({ query }) => {
    if (query.queryKey === ME_QUERY_KEY) heard();
  });
  comeBack();
  expect(covers).toEqual([]);
  await vi.runAllTimersAsync();
  quiet();
  expect(server).toHaveBeenCalledOnce();
  expect(covers).toEqual([null]);
  expect(heard).not.toHaveBeenCalled();
  expect(client.getQueryData(card)).toBe('an answer');
});

test.each([{ id: 2 }, { role_id: 3 }, { access_revision: 'two' }])('changed access drops the answers on screen %o', async (change) => {
  server.mockResolvedValue(Response.json({ ...me, ...change }));
  comeBack();
  await vi.runAllTimersAsync();
  expect(client.getQueryData(ME_QUERY_KEY)).toEqual({ ...me, ...change });
  expect(client.getQueryData(card)).toBeUndefined();
});

test('a new name is taken without dropping the answers', async () => {
  server.mockResolvedValue(Response.json({ ...me, name: 'Amal' }));
  comeBack();
  await vi.runAllTimersAsync();
  expect(client.getQueryData(ME_QUERY_KEY)).toEqual({ ...me, name: 'Amal' });
  expect(client.getQueryData(card)).toBe('an answer');
});

test('a session that ended meanwhile leaves for the sign-in page at once', async () => {
  server.mockImplementation(async () => refuse(401, 'unauthenticated'));
  comeBack();
  await vi.advanceTimersByTimeAsync(0);
  expect(server).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledOnce();
  expect(client.getQueryData(card)).toBeUndefined();
  expect(covers.at(-1)?.error).toMatchObject({ status: 401 });
});

test('a refused person loses the page at once', async () => {
  server.mockImplementation(async () => refuse(403, 'forbidden'));
  comeBack();
  await vi.advanceTimersByTimeAsync(0);
  expect(server).toHaveBeenCalledOnce();
  expect(accessDenied()).toBe(true);
  expect(client.getQueryData(card)).toBeUndefined();
});

test.each([
  ['no network', async () => { throw new TypeError('offline'); }],
  ['a server that restarts', async () => refuse(503, 'unavailable')],
])('%s is tried for seven seconds before the page is covered', async (_name, answer) => {
  server.mockImplementation(answer);
  comeBack();
  await vi.advanceTimersByTimeAsync(6900);
  expect(covers).toEqual([]);
  await vi.advanceTimersByTimeAsync(200);
  expect(server).toHaveBeenCalledTimes(4);
  expect(covers).toHaveLength(1);
  expect(covers[0]?.error).toBeTruthy();
  expect(client.getQueryData(card)).toBe('an answer');
  // The next return tries again by itself.
  server.mockImplementation(async () => Response.json(me));
  comeBack();
  await vi.runAllTimersAsync();
  expect(covers.at(-1)).toBeNull();
});

test('leaving again during the check drops it without covering the page', async () => {
  server.mockImplementation((_path: string, { signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason as Error));
  }));
  comeBack();
  await vi.advanceTimersByTimeAsync(0);
  say('blur');
  await vi.runAllTimersAsync();
  expect(server).toHaveBeenCalledOnce();
  expect(covers).toEqual([]);
});

test('a page the browser kept in its memory is covered until the answer', async () => {
  say('pagehide');
  expect(covers).toEqual([{ error: null }]);
  say('pageshow');
  await vi.runAllTimersAsync();
  expect(covers).toEqual([{ error: null }, null]);
});
