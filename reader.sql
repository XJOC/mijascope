-- A read-only PostgreSQL account for the MijaScope Dify dashboard.
-- Change the password first (letters and digits only, it goes into a URL).
-- Run it once, after Dify has started and made its tables, from Dify's docker folder:
--   docker compose exec -T db_postgres psql -U postgres -d dify -v ON_ERROR_STOP=1 < reader.sql
-- Use your own database user and name if you changed Dify's defaults.
--
-- It grants single columns: no prompts, no answers, no inputs or outputs, no
-- users, no e-mail addresses, no provider credentials.
--
-- To remove everything it made, run these four with the same psql command:
--   DROP FUNCTION mijascope_step_retries();
--   DROP FUNCTION mijascope_step_model(uuid);
--   DROP OWNED BY mijascope_reader;
--   DROP ROLE mijascope_reader;

CREATE ROLE mijascope_reader LOGIN PASSWORD 'change-this-password';
ALTER ROLE mijascope_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE dify TO mijascope_reader;
GRANT USAGE ON SCHEMA public TO mijascope_reader;

GRANT SELECT (id, name) ON apps TO mijascope_reader;
GRANT SELECT (id, app_id, created_at, status, total_steps, elapsed_time, total_tokens, triggered_from)
  ON workflow_runs TO mijascope_reader;
-- execution_metadata holds tokens, price and currency of a step, as JSON text.
GRANT SELECT (id, app_id, workflow_run_id, workflow_id, node_id, node_type, title, status, created_at, execution_metadata)
  ON workflow_node_executions TO mijascope_reader;
GRANT SELECT (id, app_id, workflow_run_id, created_at, status, invoke_from, provider_response_latency,
              message_tokens, answer_tokens, total_price, currency, model_provider, model_id)
  ON messages TO mijascope_reader;

-- How many times each step was retried. Dify keeps the earlier tries in the same
-- field as the prompts; this function gives their number and nothing else of
-- them. A function, not a view: PostgreSQL would let a view block Dify's own
-- changes to these columns when Dify is upgraded.
CREATE FUNCTION mijascope_step_retries()
  RETURNS TABLE (app_id uuid, title text, created_at timestamp, retries integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT app_id, CAST(title AS text), created_at,
         COALESCE(json_array_length(CAST(process_data AS json) -> '__dify_retry_history'), 0)
  FROM public.workflow_node_executions
  WHERE process_data LIKE '%"__dify_retry_history"%'
$$;
REVOKE ALL ON FUNCTION mijascope_step_retries() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mijascope_step_retries() TO mijascope_reader;

-- Dify keeps a step's model in the same field as its prompts. This function hands
-- out the model's name only.
CREATE FUNCTION mijascope_step_model(step uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT concat_ws('/', NULLIF(regexp_replace(j.model_provider, '^.*/', ''), ''), j.model_name)
  FROM public.workflow_node_executions s,
       json_to_record(CAST(NULLIF(s.process_data, '') AS json)) AS j(model_provider text, model_name text)
  WHERE s.id = step
$$;
REVOKE ALL ON FUNCTION mijascope_step_model(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mijascope_step_model(uuid) TO mijascope_reader;
