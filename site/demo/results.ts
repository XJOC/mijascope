import type { BuilderDef } from '../src/api/builder';
import type { FilterValues, PreviewSqlBody, QueryResult, RowsRequest } from '../src/api/types';
import { builderSql } from '../src/features/builder/builderSql';
import { DIALECTS } from '../src/features/builder/dialect';
import { database } from '../demo/data';
import { execute, render } from './sql';
import { state, visibleBoards, visibleQuestions } from './state';

function output(result: QueryResult, path: string) {
  const { columns, rows, truncated } = result;
  const headers = new Headers({ 'X-Row-Count': String(rows.length), 'X-Truncated': String(truncated) });
  if (!path.endsWith('.csv')) return Response.json(result, { headers });
  const csv = [columns, ...rows].map(row => row.map(value => {
    const text = typeof value === 'string' && /^[\s]*[=+@-]/.test(value) ? "'" + value : String(value ?? '');
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
  headers.set('Content-Type', 'text/csv;charset=utf-8');
  return new Response('\uFEFF' + csv, { headers });
}

const written = (def: BuilderDef) => builderSql(DIALECTS[database.kind], def);

function query(path: string, input: unknown) {
  if (path.startsWith('/projects/1/preview-sql')) {
    const preview = input as PreviewSqlBody;
    return render('sql' in preview ? preview.sql : written(preview.builder), preview.values ?? {});
  }
  const { filters, by, split } = input as RowsRequest;
  const [, kind, target, action] = path.split('/');
  const source = kind === 'questions'
    ? visibleQuestions().find(q => q.id === Number(target))
    : visibleBoards().flatMap(b => b.widgets).find(w => w.id === Number(target));
  if (!source || source.project_id !== 1) throw Error('not_found');
  const values: FilterValues = { ...filters };
  if (action?.startsWith('rows')) {
    if (!by || !source.rows_sql || by.column !== source.visual_config.x) throw Error('invalid_input');
    values.value = [by.value];
    if (split) values.split = [split.value];
    return render(source.rows_sql, values);
  }
  return render(source.sql_query || (source.builder ? written(source.builder) : ''), values);
}

export async function result(path: string, body: unknown, signal?: AbortSignal | null) {
  if (!state.projects[0]?.is_active) throw Error('not_found');
  const sql = query(path, body);
  if (!sql.trim()) throw Error('sql_empty');
  const data = await execute(sql, signal);
  return output(data, path);
}
