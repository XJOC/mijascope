"""Writes dify.json, the version 1 dashboard draft. Card SQL lives here once."""
import json
from pathlib import Path

START = {"name": "start", "label": "From", "kind": "date", "multiple": False, "allowed_values": [],
         "range_to": "end"}
END = {"name": "end", "label": "To", "kind": "date", "multiple": False, "allowed_values": []}
APP = {"name": "app", "label": "App", "kind": "text", "multiple": False, "allowed_values": []}
ALL = [START, END, APP]


def where(column="created_at", app="app_id"):
    """The dates (UTC days) and the typed app name, on one table."""
    return (f"[[AND {column} >= CAST({{{{start}}}} AS date)]] [[AND {column} < CAST({{{{end}}}} AS date) + 1]] "
            f"[[AND {app} IN (SELECT id FROM apps WHERE lower(name) = lower({{{{app}}}}))]]")


def app_name(ref):
    return f"COALESCE((SELECT name FROM apps WHERE id = {ref}), 'Deleted app')"


def steps_run(run):
    """Step rows of one run, so each round of a loop counts; Dify's total_steps does not count them."""
    return f"NULLIF((SELECT count(*) FROM workflow_node_executions n WHERE n.workflow_run_id = {run}), 0)"


# What a model was billed for, one row per model call Dify wrote down. Workflow
# and chatflow runs carry it on their steps (an iteration or loop step repeats
# the sum of its children, so it is left out); chat apps without a workflow
# carry it on the message.
CALLS = f"""calls AS (
  SELECT s.app_id, s.workflow_run_id AS run_id, s.created_at, s.workflow_id, s.node_id, s.id AS step_id,
         m.total_tokens AS tokens, m.total_price AS cost, m.currency, CAST(NULL AS text) AS model
  FROM workflow_node_executions s
  CROSS JOIN LATERAL json_to_record(CAST(s.execution_metadata AS json)) AS m(total_tokens numeric, total_price numeric, currency text)
  WHERE s.execution_metadata LIKE '%"total_price"%' AND s.node_type NOT IN ('iteration', 'loop') {where('s.created_at', 's.app_id')}
  UNION ALL
  SELECT app_id, id, created_at, NULL, NULL, NULL, message_tokens + answer_tokens, total_price, currency,
         concat_ws('/', NULLIF(regexp_replace(model_provider, '^.*/', ''), ''), model_id)
  FROM messages
  WHERE workflow_run_id IS NULL {where()}
)"""
# A run: one workflow run, or one answer of a chat app that has no workflow.
RUNS = f"""runs AS (
  SELECT id, app_id, created_at, status, elapsed_time AS seconds, total_tokens AS tokens,
         triggered_from = 'debugging' AS test
  FROM workflow_runs
  WHERE 1 = 1 {where()}
  UNION ALL
  SELECT id, app_id, created_at, CASE WHEN status = 'error' THEN 'failed' ELSE 'succeeded' END,
         provider_response_latency, message_tokens + answer_tokens, invoke_from = 'debugger'
  FROM messages
  WHERE workflow_run_id IS NULL {where()}
)"""
MONEY = "CAST(round(sum(cost), 4) AS float8)"
CURRENCY = "COALESCE(NULLIF(currency, ''), 'Unknown')"

TOTAL_COST = f"""WITH {CALLS},
c AS (SELECT {CURRENCY} AS currency, sum(cost) AS cost FROM calls GROUP BY 1 HAVING sum(cost) > 0)
SELECT COALESCE(string_agg(currency || chr(160) || to_char(cost, 'FM999999999990.00'), chr(160) || '+ ' ORDER BY currency DESC), '0') AS "Cost"
FROM c"""

RUN_COUNT = f"""WITH {RUNS}
SELECT count(*) AS "Runs" FROM runs"""

FAILED = f"""WITH {RUNS}
SELECT CAST(COALESCE(round(100.0 * count(*) FILTER (WHERE status = 'failed') / NULLIF(count(*), 0), 1), 0) AS float8) AS "Failed (%)" FROM runs"""

TOKENS = f"""WITH {CALLS}
SELECT CAST(COALESCE(sum(tokens), 0) AS bigint) AS "Tokens" FROM calls"""

# The dearest runs of each currency; currencies are never ranked against each other.
TOP_RUNS = f"""WITH {CALLS},
{RUNS},
c AS (
  SELECT run_id, {CURRENCY} AS currency, sum(cost) AS cost, sum(tokens) AS tokens
  FROM calls WHERE run_id IS NOT NULL GROUP BY 1, 2
),
ranked AS (
  SELECT r.id, r.created_at, r.app_id, r.status, r.seconds, r.test, c.currency, c.cost, c.tokens,
         row_number() OVER (PARTITION BY c.currency ORDER BY c.cost DESC, r.created_at DESC) AS place
  FROM c JOIN runs r ON r.id = c.run_id
  WHERE c.cost > 0
)
SELECT {app_name('ranked.app_id')} || CASE WHEN test THEN ' (test run)' ELSE '' END AS "App",
  CAST(round(cost, 4) AS float8) AS "Cost", currency AS "Currency",
  to_char(created_at, 'YYYY-MM-DD HH24:MI') AS "Started (UTC)",
  CAST(tokens AS bigint) AS "Tokens", {steps_run('ranked.id')} AS "Steps run",
  CAST(round(CAST(seconds AS numeric), 1) AS float8) AS "Seconds", status AS "Result"
FROM ranked WHERE place <= 10
ORDER BY currency DESC, place"""

PER_DAY = f"""WITH {CALLS},
s AS (
  SELECT CAST(created_at AS date) AS day, sum(cost) FILTER (WHERE currency = 'USD') AS usd,
         sum(cost) FILTER (WHERE currency = 'RMB') AS rmb
  FROM calls GROUP BY 1
),
edges AS (
  SELECT day AS x FROM s
  [[UNION ALL SELECT CAST({{{{start}}}} AS date)]]
  [[UNION ALL SELECT CAST({{{{end}}}} AS date)]]
),
bounds AS (SELECT min(x) AS lo, max(x) AS hi FROM edges),
days AS (
  SELECT CAST(g AS date) AS day
  FROM bounds, generate_series(CAST(bounds.lo AS timestamp), CAST(bounds.hi AS timestamp), INTERVAL '1 day') AS g
)
SELECT to_char(days.day, 'YYYY-MM-DD') AS "Day",
  CAST(round(COALESCE(s.usd, 0), 2) AS float8) AS "USD",
  CAST(round(COALESCE(s.rmb, 0), 2) AS float8) AS "RMB"
FROM days LEFT JOIN s ON s.day = days.day
ORDER BY days.day"""

BY_APP = f"""WITH {CALLS},
{RUNS},
c AS (SELECT app_id, {CURRENCY} AS currency, sum(cost) AS cost, sum(tokens) AS tokens FROM calls GROUP BY 1, 2),
n AS (SELECT app_id, count(*) AS runs FROM runs GROUP BY 1)
SELECT {app_name('c.app_id')} AS "App", CAST(round(c.cost, 4) AS float8) AS "Cost", c.currency AS "Currency",
  CAST(COALESCE(n.runs, 0) AS bigint) AS "Runs", CAST(c.tokens AS bigint) AS "Tokens"
FROM c LEFT JOIN n ON n.app_id = c.app_id
ORDER BY c.currency DESC, c.cost DESC, 1
LIMIT 50"""

# The model of a workflow step sits beside the prompt text, which the reader may
# not see. One function of reader.sql returns the model's name and nothing else;
# it is asked once per step of a workflow version, not once per run.
BY_MODEL = f"""WITH {CALLS},
g AS (
  SELECT workflow_id, node_id, model AS known, {CURRENCY} AS currency,
         CAST(max(CAST(step_id AS text)) AS uuid) AS sample, sum(cost) AS cost, sum(tokens) AS tokens, count(*) AS calls
  FROM calls GROUP BY 1, 2, 3, 4
),
named AS (
  SELECT COALESCE(known, mijascope_step_model(sample), 'Unknown model') AS model, currency, cost, tokens, calls FROM g
)
SELECT model AS "Model", CAST(round(sum(cost), 4) AS float8) AS "Cost", currency AS "Currency",
  CAST(sum(calls) AS bigint) AS "Calls", CAST(sum(tokens) AS bigint) AS "Tokens"
FROM named
GROUP BY model, currency
ORDER BY currency DESC, sum(cost) DESC, model
LIMIT 50"""

# Steps that did not work the first time. Dify keeps each earlier try inside the
# step's process_data, which also holds prompts, so a function of reader.sql gives
# only how many tries there were. No tokens or price are kept for them.
TROUBLE = f"""WITH bad AS (
  SELECT app_id, title, retries, 0 AS failed
  FROM mijascope_step_retries()
  WHERE 1 = 1 {where()}
  UNION ALL
  SELECT app_id, title, 0, 1
  FROM workflow_node_executions
  WHERE status IN ('failed', 'exception') AND node_type NOT IN ('iteration', 'loop') {where()}
)
SELECT {app_name('bad.app_id')} || ': ' || title AS "App and step",
  CAST(sum(retries) AS bigint) AS "Retries", CAST(sum(failed) AS bigint) AS "Failures"
FROM bad
GROUP BY app_id, title
ORDER BY sum(retries) + sum(failed) DESC, 1
LIMIT 20"""

LONGEST = f"""WITH {RUNS}
SELECT {app_name('slow.app_id')} AS "App",
  CAST(round(CAST(seconds AS numeric), 1) AS float8) AS "Seconds", {steps_run('slow.id')} AS "Steps run",
  to_char(created_at, 'YYYY-MM-DD HH24:MI') AS "Started (UTC)",
  CAST(tokens AS bigint) AS "Tokens", status AS "Result"
FROM (SELECT * FROM runs ORDER BY seconds DESC NULLS LAST, created_at DESC LIMIT 10) AS slow
ORDER BY seconds DESC NULLS LAST, created_at DESC"""


def card(ref, title, chart, sql, x, y, width, height):
    return {"ref": ref, "title": title, "chart_type": chart, "sql_query": sql, "builder": None,
            "rows_sql": None, "visual_config": {"x": x, "y": y, "money": []}, "filters": ALL,
            "width": width, "height": height}


CARDS = [
    card("cost", "Model cost", "kpi", TOTAL_COST, None, [], 6, 1),
    card("runs", "Runs", "kpi", RUN_COUNT, None, [], 6, 1),
    card("failed", "Failed runs (%)", "kpi", FAILED, None, [], 6, 1),
    card("tokens", "Tokens", "kpi", TOKENS, None, [], 6, 1),
    card("top_runs", "Most expensive runs", "table", TOP_RUNS, None, [], 24, 3),
    card("per_day", "Cost per day, USD and RMB", "line", PER_DAY, "Day", ["USD", "RMB"], 24, 2),
    card("by_app", "Cost by app", "table", BY_APP, None, [], 12, 3),
    card("by_model", "Cost by model", "table", BY_MODEL, None, [], 12, 3),
    card("trouble", "Retried and failed steps", "table", TROUBLE, None, [], 24, 2),
    card("longest", "Longest runs", "table", LONGEST, None, [], 24, 3),
]

placements = [{"dashboard_ref": "dify", "question_ref": c["ref"], "tab_id": None, "position": i,
               "width": c.pop("width"), "height": c.pop("height")} for i, c in enumerate(CARDS)]
draft = {
    "version": 1, "grid": 24, "engine": "postgres",
    "dashboard": {
        "ref": "dify", "title": "Dify: model cost across all apps",
        "description": "Cost as Dify wrote it down, each currency on its own. Dify stores no cost for a failed or retried try. Days are UTC. Test runs from the editor are included. The app filter takes an app's name.",
        "filters": ALL,
    },
    "questions": CARDS,
    "placements": placements,
}
out = Path(__file__).resolve().parent.parent / "dify.json"
out.write_text(json.dumps(draft, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
print(out, out.stat().st_size, "bytes")
