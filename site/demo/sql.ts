import type { Cell, FilterValues, QueryResult } from '../src/api/types';
import { schema, tableRows } from '../demo/data';

export const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
export const literal = (value: Cell) => typeof value === 'string' ? "'" + value.replaceAll("'", "''") + "'" : String(value);

function tables() {
  return schema.tables.map(table => {
    const data = tableRows(table.name, new URLSearchParams(), true);
    if (!data) throw Error('query_failed');
    const name = quote(table.name);
    const columns = table.columns.map(c => quote(c.name) + (c.type === 'integer' ? ' INTEGER' : ' TEXT'));
    const values = data.result.rows.map(row => '(' + row.map(literal).join(',') + ')');
    return 'CREATE TABLE ' + name + '(' + columns.join(',') + ');INSERT INTO ' + name + ' VALUES ' + values.join(',') + ';';
  });
}

let worker: Worker | undefined;
let sequence = 0;
interface Answer { id: number; result?: QueryResult; error?: string }
const pending = new Map<number, (answer: Answer) => void>();

function stop() {
  worker?.terminate();
  worker = undefined;
  for (const [id, finish] of pending) finish({ id, error: 'query_timeout' });
}

export function execute(sql: string, signal?: AbortSignal | null) {
  signal?.throwIfAborted();
  if (pending.size >= 32 || sql.length > 32768) return Promise.reject(Error('query_failed'));
  const id = ++sequence;
  const seed = worker ? undefined : tables();
  if (!worker) {
    worker = new Worker(new URL('./engine.js', import.meta.url), { type: 'module' });
    worker.onerror = stop;
    worker.onmessage = ({ data }: MessageEvent<Answer>) => pending.get(data.id)?.(data);
  }
  const current = worker;
  return new Promise<QueryResult>((resolve, reject) => {
    const timer = setTimeout(stop, 5000);
    const abort = () => pending.get(id)?.({ id, error: 'query_timeout' });
    pending.set(id, answer => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      pending.delete(id);
      if (answer.result) resolve(answer.result);
      else reject(Error(answer.error));
    });
    signal?.addEventListener('abort', abort, { once: true });
    current.postMessage({ id, sql, tables: seed });
  });
}

export function render(sql: string, values: FilterValues) {
  // A filter is called whatever its board calls it, in any language.
  const slot = /\{\{([^{}]*)\}\}/g;
  const picked = (name = '') => values[name.trim()] ?? [];
  return sql.replace(/\[\[([\s\S]*?)\]\]/g, (_, clause: string) =>
    [...clause.matchAll(slot)].every(m => picked(m[1]).length) ? clause : '')
    .replace(slot, (_, name: string) => picked(name).map(literal).join(',') || 'NULL');
}
