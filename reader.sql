-- A read-only PostgreSQL account for the MijaScope LiteLLM dashboard.
-- Change the password first (letters and digits only, it goes into a URL).
-- Run it once, after LiteLLM has started and made its tables:
--   docker compose exec -T db psql -U llmproxy -d litellm -v ON_ERROR_STOP=1 < reader.sql
-- Use your own database user and name if they differ from LiteLLM's compose file.
--
-- It grants single columns. LiteLLM_SpendLogs (prompts, answers, IP addresses),
-- users, e-mail addresses, credentials and model settings are not granted at all.
-- `token` and `api_key` are the SHA-256 hashes of virtual keys: they are needed
-- to put an alias on each key. LiteLLM does not accept a hash as a key.

CREATE ROLE mijascope_reader LOGIN PASSWORD 'change-this-password';
ALTER ROLE mijascope_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE litellm TO mijascope_reader;
GRANT USAGE ON SCHEMA public TO mijascope_reader;

GRANT SELECT (date, api_key, model, model_group, spend, prompt_tokens, completion_tokens,
              api_requests, failed_requests)
  ON "LiteLLM_DailyUserSpend" TO mijascope_reader;

GRANT SELECT (team_id, date, api_key, model, model_group, spend, prompt_tokens, completion_tokens,
              api_requests, failed_requests)
  ON "LiteLLM_DailyTeamSpend" TO mijascope_reader;

GRANT SELECT (team_id, team_alias, spend, max_budget, budget_duration)
  ON "LiteLLM_TeamTable" TO mijascope_reader;
GRANT SELECT (team_id, team_alias, deleted_at)
  ON "LiteLLM_DeletedTeamTable" TO mijascope_reader;

GRANT SELECT (token, key_alias, key_name, team_id, created_at, expires, max_budget, budget_id, spend)
  ON "LiteLLM_VerificationToken" TO mijascope_reader;
GRANT SELECT (token, key_alias, key_name, team_id, created_at, expires, max_budget, budget_id, spend, deleted_at)
  ON "LiteLLM_DeletedVerificationToken" TO mijascope_reader;
GRANT SELECT (budget_id, max_budget)
  ON "LiteLLM_BudgetTable" TO mijascope_reader;

-- LiteLLM v1.104 or later. On an older release these last two lines fail; everything
-- before them is already granted. The "Slowest models" card then says that the database
-- rejected its query: delete that card, or run these two lines after upgrading.
GRANT SELECT (total_response_time_ms, timed_requests) ON "LiteLLM_DailyUserSpend" TO mijascope_reader;
GRANT SELECT (total_response_time_ms, timed_requests) ON "LiteLLM_DailyTeamSpend" TO mijascope_reader;
