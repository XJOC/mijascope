import type { Me } from '../src/api/types';
import { schema } from '../demo/data';
import { demoRequest } from '../demo/api';
import { adminRead, adminWrite } from './admin';
import { content } from './content';
import { result } from './results';
import { detail, edit, index, now, recent, remember, state, summaries, tree, visibleBoards, visibleQuestions } from './state';

function read(path: string, params: URLSearchParams) {
  switch (path) {
    case '/auth/me': return { ...state.users[0], id: 1, name: state.users[0]?.name ?? 'Sara',
      email: 'sara@example.invalid', role: 'admin', role_name: state.roles[0]?.name, access_revision: 'demo' } satisfies Me;
    case '/identity': return state.identity;
    case '/settings': return state.settings;
    case '/workspace/tree': return tree();
    case '/search/index': return index();
    case '/me/recent': return [...recent.values()].reverse();
    case '/projects/1/schema': return schema;
    case '/projects/1/labels': return state.labels;
    case '/questions': return summaries().filter(q => !params.has('folder_id') || q.folder_id === Number(params.get('folder_id')));
  }
  const q = visibleQuestions().find(q => path === '/questions/' + q.id);
  if (q) return detail(q);
  const board = visibleBoards().find(b => path === '/dashboards/' + b.id);
  if (board) {
    const { id, title, folder_id } = board;
    if (!params.has('peek')) remember({ kind: 'dashboard', id, title, folder_id, viewed_at: now() });
    return board;
  }
  return adminRead(path);
}

function write(path: string, method: string, input: unknown, params: URLSearchParams) {
  const board = visibleBoards().find(b => path === '/me/favorites/' + b.id);
  if (board) {
    state.favorites = state.favorites.filter(id => id !== board.id);
    if (method === 'PUT') state.favorites.push(board.id);
    return null;
  }
  if (!path.startsWith('/admin/')) throw Error('unavailable');
  const saved = content(path, method, input, params);
  return saved === undefined ? adminWrite(path, method, input) : saved;
}

function respond(data: unknown) {
  if (data === undefined) throw Error('not_found');
  return Response.json(data);
}

function failure(error: unknown) {
  let code = error instanceof Error ? error.message : '';
  if (code === 'unavailable') {
    document.dispatchEvent(new Event('demo-unavailable'));
    code = 'source_not_configured';
  }
  if (!/^(not_found|conflict|invalid_input|sql_\w+|query_timeout|query_failed|identity_\w+|source_not_configured)$/.test(code)) {
    code = 'query_failed';
  }
  return Response.json({ code }, { status: code === 'not_found' ? 404 : 422 });
}

export async function request(url: string, init: RequestInit): Promise<Response> {
  init.signal?.throwIfAborted();
  const [path = '', query] = url.split('?');
  const params = new URLSearchParams(query);
  const method = init.method ?? 'GET';
  try {
    if (method === 'GET') {
      const table = /^\/projects\/1\/tables\/(\w+)\/(rows|export\.csv)$/.exec(path);
      if (table?.[1]) {
        const data = demoRequest('/api/v1' + url, init);
        if (data.ok && table[2] === 'rows') remember({ kind: 'table', project_id: 1, table: table[1], viewed_at: now() });
        return data;
      }
      return respond(read(path, params));
    }
    if (path === '/auth/logout' || path === '/admin/assistant/link' && method === 'DELETE') return new Response(null, { status: 204 });
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    if (method === 'POST' && /^\/(projects\/1\/preview-sql(\/export\.(json|csv))?|(widgets|questions)\/\d+\/(run|rows|rows\.csv|export\.(json|csv)))$/.test(path)) {
      return await result(path, body, init.signal);
    }
    if (method === 'POST' && path === '/admin/projects/1/test') {
      await result('/projects/1/preview-sql', { sql: 'SELECT 1' }, init.signal);
      return respond({ ok: true });
    }
    const data = edit(() => write(path, method, body, params));
    return data === null ? new Response(null, { status: 204 }) : respond(data);
  } catch (error) {
    init.signal?.throwIfAborted();
    return failure(error);
  }
}
