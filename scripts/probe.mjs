// Writes down what Dify stored, beside what the model server served.
import { writeFileSync } from 'node:fs';
import { psql, say } from './lib.mjs';

const show = (title, sql) => say(`\n== ${title} ==\n${psql(sql)}`);
for (const table of ['apps', 'workflow_runs', 'workflow_node_executions', 'messages']) {
  show(`${table}: columns`, `SELECT string_agg(column_name || ':' || data_type, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name = '${table}';`);
  show(`${table}: indexes`, `SELECT indexdef FROM pg_indexes WHERE tablename = '${table}';`);
}
show('apps', 'SELECT id, name, mode FROM apps;');
show('runs', `SELECT a.name, r.triggered_from, r.status, r.total_tokens, r.total_steps, round(r.elapsed_time::numeric, 2), r.exceptions_count, count(*) OVER (PARTITION BY a.name, r.status) FROM workflow_runs r JOIN apps a ON a.id = r.app_id ORDER BY a.name, r.created_at;`);
show('node executions by app, node type and status', `SELECT a.name, n.node_type, n.status, n.triggered_from, (n.workflow_run_id IS NULL) AS no_run, count(*), sum((n.execution_metadata::json ->> 'total_tokens')::numeric) AS tokens, sum((n.execution_metadata::json ->> 'total_price')::numeric) AS price, string_agg(DISTINCT n.execution_metadata::json ->> 'currency', ',') AS currency
  FROM workflow_node_executions n JOIN apps a ON a.id = n.app_id GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3;`);
show('one metadata sample per node type and status', `SELECT DISTINCT ON (node_type, status) node_type, status, execution_metadata FROM workflow_node_executions ORDER BY node_type, status, created_at;`);
show('keys in process_data and outputs of model nodes', `SELECT DISTINCT ON (node_type, status) node_type, status, (SELECT string_agg(k, ',') FROM json_object_keys(COALESCE(NULLIF(process_data, ''), '{}')::json) k) AS process_data, (SELECT string_agg(k, ',') FROM json_object_keys(COALESCE(NULLIF(outputs, ''), '{}')::json) k) AS outputs, left(process_data::json ->> 'model_provider', 60), process_data::json ->> 'model_name', (process_data::json -> 'usage')::text FROM workflow_node_executions WHERE node_type IN ('llm', 'question-classifier', 'agent') ORDER BY node_type, status, created_at;`);
show('what the earlier tries hold: tries, with an output, with process data, keys of their metadata', `SELECT count(*), count(*) FILTER (WHERE e -> 'outputs' <> '{}'::jsonb), count(*) FILTER (WHERE e -> 'process_data' <> '{}'::jsonb), (SELECT string_agg(DISTINCT k, ',') FROM workflow_node_executions x, jsonb_array_elements((x.process_data::jsonb) -> '__dify_retry_history') AS h, jsonb_object_keys(h -> 'execution_metadata') AS k WHERE x.process_data LIKE '%__dify_retry_history%') FROM workflow_node_executions n, jsonb_array_elements((n.process_data::jsonb) -> '__dify_retry_history') AS e WHERE n.process_data LIKE '%__dify_retry_history%';`);
show('steps with a retry history', `SELECT a.name, n.node_type, n.status, n.workflow_run_id, n.execution_metadata, left((n.process_data::json -> '__dify_retry_history')::text, 1500) FROM workflow_node_executions n JOIN apps a ON a.id = n.app_id WHERE n.process_data LIKE '%__dify_retry_history%' ORDER BY a.name, n.created_at LIMIT 6;`);
show('run totals against step totals', `SELECT a.name, r.status, r.total_tokens, r.total_steps, (SELECT count(*) FROM workflow_node_executions n WHERE n.workflow_run_id = r.id) AS rows, (SELECT sum((n.execution_metadata::json ->> 'total_tokens')::numeric) FILTER (WHERE n.node_type NOT IN ('iteration','loop')) FROM workflow_node_executions n WHERE n.workflow_run_id = r.id) AS step_tokens, (SELECT sum((n.execution_metadata::json ->> 'total_tokens')::numeric) FILTER (WHERE n.node_type IN ('iteration','loop')) FROM workflow_node_executions n WHERE n.workflow_run_id = r.id) AS container_tokens, m.total_price, m.currency, m.message_tokens + m.answer_tokens AS message_tokens FROM workflow_runs r JOIN apps a ON a.id = r.app_id LEFT JOIN messages m ON m.workflow_run_id = r.id ORDER BY a.name, r.created_at;`);
show('conversation names', `SELECT a.name, c.name FROM conversations c JOIN apps a ON a.id = c.app_id LIMIT 4;`);
show('messages', `SELECT a.name, m.app_mode, m.status, m.model_provider, m.model_id, m.message_tokens, m.answer_tokens, m.total_price, m.currency, m.invoke_from, (m.workflow_run_id IS NOT NULL) AS in_run FROM messages m JOIN apps a ON a.id = m.app_id ORDER BY a.name, m.created_at;`);
const ledger = await (await fetch('http://127.0.0.1:8000/ledger')).json();
writeFileSync('out/ledger.json', JSON.stringify(ledger, null, 1));
const served = new Map();
for (const c of ledger) {
  const key = `${c.model ?? c.path} ${c.status} ${c.asked ? 'asked by the test' : 'other'}`;
  const at = served.get(key) ?? [0, 0, 0];
  served.set(key, [at[0] + 1, at[1] + (c.prompt_tokens ?? 0), at[2] + (c.completion_tokens ?? 0)]);
}
say('\n== served by the model server: calls, input tokens, output tokens ==');
for (const [key, v] of [...served].sort()) say(key, v.join(' '));
