"""Writes litellm.json, the version 1 dashboard draft. Card SQL lives here once."""
import json
from pathlib import Path

START = {"name": "start", "label": "From", "kind": "date", "multiple": False, "allowed_values": [],
         "range_to": "end"}
END = {"name": "end", "label": "To", "kind": "date", "multiple": False, "allowed_values": []}
TEAM = {"name": "team", "label": "Team", "kind": "text", "multiple": False, "allowed_values": []}
ALL = [START, END, TEAM]

DATES = "[[AND date >= CAST({{start}} AS text)]] [[AND date <= CAST({{end}} AS text)]]"
# The teams that carry the typed name, deleted ones included.
PICKED = """picked AS (
  SELECT team_id FROM "LiteLLM_TeamTable" WHERE 1 = 0 [[OR lower(team_alias) = lower({{team}})]]
  UNION
  SELECT team_id FROM "LiteLLM_DeletedTeamTable" WHERE 1 = 0 [[OR lower(team_alias) = lower({{team}})]]
)"""
COLUMNS = ("date, api_key, model, model_group, spend, prompt_tokens, completion_tokens, "
           "api_requests, failed_requests")
# LiteLLM records these from v1.104; no other card may depend on them.
LATENCY = ", total_response_time_ms, timed_requests"
# Without a team every request is in the user table; the team table only holds
# requests that carried a team, so it is read only when a team is chosen.
def usage(columns):
    return f"""WITH {PICKED},
u AS (
  SELECT {columns} FROM "LiteLLM_DailyUserSpend"
  WHERE 1 = 1 [[AND CAST({{{{team}}}} AS text) IS NULL]] {DATES}
  UNION ALL
  SELECT {columns} FROM "LiteLLM_DailyTeamSpend"
  WHERE team_id IN (SELECT team_id FROM picked) {DATES}
)"""


USAGE = usage(COLUMNS)
MODEL = "COALESCE(NULLIF(model_group, ''), NULLIF(model, ''), 'Unknown model')"


def team_name(ref):
    return f"""COALESCE(
    (SELECT COALESCE(NULLIF(team_alias, ''), 'Unnamed team ' || left(team_id, 8)) FROM "LiteLLM_TeamTable" WHERE team_id = {ref}),
    (SELECT COALESCE(NULLIF(team_alias, ''), 'Unnamed team ' || left(team_id, 8)) || ' (deleted)' FROM "LiteLLM_DeletedTeamTable" WHERE team_id = {ref} ORDER BY deleted_at DESC LIMIT 1),
    'Unknown team ' || left({ref}, 8))"""


def kpi(expr):
    return f"{USAGE}\nSELECT {expr} FROM u"


PER_DAY = f"""{USAGE},
s AS (SELECT date, sum(spend) AS spend FROM u GROUP BY date),
edges AS (
  SELECT CAST(date AS date) AS x FROM s
  [[UNION ALL SELECT CAST({{{{start}}}} AS date)]]
  [[UNION ALL SELECT CAST({{{{end}}}} AS date)]]
),
bounds AS (SELECT min(x) AS lo, max(x) AS hi FROM edges),
days AS (
  SELECT to_char(g, 'YYYY-MM-DD') AS day
  FROM bounds, generate_series(CAST(bounds.lo AS timestamp), CAST(bounds.hi AS timestamp), INTERVAL '1 day') AS g
)
SELECT days.day AS "Day", CAST(round(CAST(COALESCE(s.spend, 0) AS numeric), 2) AS float8) AS "Spend (USD)"
FROM days LEFT JOIN s ON s.date = days.day
ORDER BY days.day"""

BY_TEAM = f"""{USAGE},
t AS (
  SELECT team_id, sum(spend) AS spend FROM "LiteLLM_DailyTeamSpend"
  WHERE COALESCE(team_id, '') <> '' [[AND CAST({{{{team}}}} AS text) IS NOT NULL AND team_id IN (SELECT team_id FROM picked)]] {DATES}
  GROUP BY team_id
),
named AS (
  SELECT {team_name('t.team_id')} AS team, t.spend FROM t
  UNION ALL
  SELECT 'No team', COALESCE((SELECT sum(spend) FROM u), 0) - COALESCE((SELECT sum(spend) FROM t), 0)
)
SELECT team AS "Team", CAST(round(CAST(sum(spend) AS numeric), 2) AS float8) AS "Spend (USD)"
FROM named
GROUP BY team
HAVING round(CAST(sum(spend) AS numeric), 2) > 0
ORDER BY sum(spend) DESC, team
LIMIT 10"""

BY_MODEL = f"""{USAGE}
SELECT {MODEL} AS "Model", CAST(round(CAST(sum(spend) AS numeric), 2) AS float8) AS "Spend (USD)"
FROM u
GROUP BY 1
HAVING round(CAST(sum(spend) AS numeric), 2) > 0
ORDER BY sum(spend) DESC, 1
LIMIT 10"""

BUDGETS = """SELECT COALESCE(NULLIF(team_alias, ''), 'Unnamed team ' || left(team_id, 8)) AS "Team",
  CASE WHEN max_budget IS NULL THEN 'No budget'
       WHEN max_budget = 0 THEN 'Zero budget'
       ELSE CAST(round(CAST(100 * spend / max_budget AS numeric), 1) AS text) || '%' END AS "Used",
  CAST(round(CAST(spend AS numeric), 2) AS float8) AS "Spend (USD)",
  CASE WHEN max_budget IS NULL THEN 'No budget' ELSE to_char(max_budget, 'FM999999990.00') END AS "Budget (USD)",
  CASE WHEN max_budget IS NULL THEN '-' ELSE COALESCE(budget_duration, 'Never') END AS "Resets every"
FROM "LiteLLM_TeamTable"
WHERE 1 = 1 [[AND lower(team_alias) = lower({{team}})]]
ORDER BY spend / NULLIF(max_budget, 0) DESC NULLS LAST, spend DESC, 1
LIMIT 100"""


def key_column(column):
    return f"""COALESCE(
    (SELECT {column} FROM "LiteLLM_VerificationToken" WHERE token = k.api_key),
    (SELECT {column} FROM "LiteLLM_DeletedVerificationToken" WHERE token = k.api_key ORDER BY deleted_at DESC LIMIT 1))"""


KEYS = f"""{USAGE},
k AS (
  SELECT api_key, sum(api_requests) AS requests, sum(failed_requests) AS failed, sum(spend) AS spend
  FROM u GROUP BY api_key
  ORDER BY sum(spend) DESC, api_key
  LIMIT 10
),
n AS (
  SELECT k.*,
    {key_column("NULLIF(key_alias, '')")} AS alias,
    {key_column("key_name")} AS masked,
    {key_column("team_id")} AS team_id,
    EXISTS (SELECT 1 FROM "LiteLLM_VerificationToken" WHERE token = k.api_key) AS live,
    EXISTS (SELECT 1 FROM "LiteLLM_DeletedVerificationToken" WHERE token = k.api_key) AS gone
  FROM k
)
SELECT CASE WHEN api_key = 'litellm_proxy_master_key' THEN 'Master key' ELSE COALESCE(alias, masked, 'Unknown key') END || CASE WHEN gone AND NOT live THEN ' (deleted)' ELSE '' END AS "Key",
  CAST(round(CAST(spend AS numeric), 2) AS float8) AS "Spend (USD)",
  CASE WHEN COALESCE(team_id, '') = '' THEN 'No team' ELSE {team_name('n.team_id')} END AS "Team",
  CAST(requests AS bigint) AS "Requests",
  CAST(failed AS bigint) AS "Failed"
FROM n
ORDER BY spend DESC, api_key"""

FAILURES = f"""{USAGE}
SELECT {MODEL} AS "Model", CAST(sum(failed_requests) AS bigint) AS "Failed requests"
FROM u
GROUP BY 1
HAVING sum(failed_requests) > 0
ORDER BY 2 DESC, 1
LIMIT 10"""

SLOW = f"""{usage(COLUMNS + LATENCY)}
SELECT {MODEL} AS "Model",
  CAST(round(CAST(sum(total_response_time_ms) AS numeric) / sum(timed_requests) / 1000, 2) AS float8) AS "Seconds",
  CAST(sum(timed_requests) AS bigint) AS "Successful requests"
FROM u
GROUP BY 1
HAVING sum(timed_requests) > 0
ORDER BY CAST(sum(total_response_time_ms) AS numeric) / sum(timed_requests) DESC, 1
LIMIT 10"""


# Keys for a security look: newest first, deleted ones included so that a key
# made and removed again still shows. Left out: only what looks like the Admin
# UI's own sign-in key (its team, no alias, gone within a day, at most 1 USD).
KEY_FIELDS = "token, key_alias, key_name, team_id, created_at, expires, max_budget, budget_id, spend"
NEWEST = f"""WITH {PICKED},
k AS (
  SELECT {KEY_FIELDS}, false AS gone FROM "LiteLLM_VerificationToken"
  UNION ALL
  SELECT {KEY_FIELDS}, true FROM "LiteLLM_DeletedVerificationToken" d
  WHERE NOT EXISTS (SELECT 1 FROM "LiteLLM_VerificationToken" v WHERE v.token = d.token)
),
n AS (
  SELECT * FROM k
  WHERE NOT (COALESCE(team_id, '') = 'litellm-dashboard' AND COALESCE(key_alias, '') = ''
             AND COALESCE(expires <= created_at + INTERVAL '25 hours', false) AND COALESCE(max_budget <= 1, false))
    [[AND team_id IN (SELECT team_id FROM picked) AND CAST({{{{team}}}} AS text) IS NOT NULL]]
  ORDER BY created_at DESC NULLS LAST, token
  LIMIT 20
)
SELECT COALESCE(to_char(created_at, 'YYYY-MM-DD HH24:MI'), 'Unknown') AS "Created (UTC)",
  COALESCE(NULLIF(key_alias, ''), key_name, 'Unknown key') || CASE WHEN gone THEN ' (deleted)' ELSE '' END AS "Key",
  CASE WHEN COALESCE(team_id, '') = '' THEN 'No team' WHEN team_id = 'litellm-dashboard' THEN 'Admin UI' ELSE {team_name('n.team_id')} END AS "Team",
  COALESCE(to_char(COALESCE(max_budget, (SELECT b.max_budget FROM "LiteLLM_BudgetTable" b WHERE b.budget_id = n.budget_id)), 'FM999,999,999,999,990.00'), 'No budget') AS "Budget (USD)",
  CAST(round(CAST(spend AS numeric), 2) AS float8) AS "Spend (USD)"
FROM n
ORDER BY created_at DESC NULLS LAST, token"""


def card(ref, title, chart, sql, x, y, width, height, filters=ALL):
    return {"ref": ref, "title": title, "chart_type": chart, "sql_query": sql, "builder": None,
            "rows_sql": None, "visual_config": {"x": x, "y": y, "money": []}, "filters": filters,
            "width": width, "height": height}


CARDS = [
    card("spend", "Spend (USD)", "kpi",
         kpi('CAST(round(CAST(COALESCE(sum(spend), 0) AS numeric), 2) AS float8) AS "Spend (USD)"'), None, [], 6, 1),
    card("requests", "Requests", "kpi",
         kpi('CAST(COALESCE(sum(api_requests), 0) AS bigint) AS "Requests"'), None, [], 6, 1),
    card("failed", "Failed requests (%)", "kpi",
         kpi('CAST(COALESCE(round(100.0 * sum(failed_requests) / NULLIF(sum(api_requests), 0), 1), 0) AS float8) AS "Failed (%)"'), None, [], 6, 1),
    card("tokens", "Tokens", "kpi",
         kpi('CAST(COALESCE(sum(prompt_tokens + completion_tokens), 0) AS bigint) AS "Tokens"'), None, [], 6, 1),
    card("per_day", "Spend per day (USD)", "line", PER_DAY, "Day", ["Spend (USD)"], 24, 2),
    card("by_team", "Top 10 teams by spend (USD)", "hbar", BY_TEAM, "Team", ["Spend (USD)"], 12, 3),
    card("by_model", "Top 10 models by spend (USD)", "hbar", BY_MODEL, "Model", ["Spend (USD)"], 12, 3),
    card("budgets", "Team budgets and current spend (USD)", "table", BUDGETS, None, [], 12, 3, [TEAM]),
    card("keys", "Top 10 keys by spend (USD)", "table", KEYS, None, [], 12, 3),
    card("failures", "Failed requests by model, top 10", "hbar", FAILURES, "Model", ["Failed requests"], 12, 3),
    card("slow", "Slowest models: average seconds per successful request", "table", SLOW, None, [], 12, 3),
    card("newest", "Newest keys", "table", NEWEST, None, [], 24, 3, [TEAM]),
]

placements = [{"dashboard_ref": "litellm", "question_ref": c["ref"], "tab_id": None, "position": i,
               "width": c.pop("width"), "height": c.pop("height")} for i, c in enumerate(CARDS)]
draft = {
    "version": 1, "grid": 24, "engine": "postgres",
    "dashboard": {
        "ref": "litellm", "title": "LiteLLM: spend, usage and failures",
        "description": "From LiteLLM's own daily spend tables. Days are UTC. The team filter takes a team's name as written in LiteLLM. The budget and newest keys tables ignore the dates.",
        "filters": ALL,
    },
    "questions": CARDS,
    "placements": placements,
}
out = Path(__file__).resolve().parent.parent / "litellm.json"
out.write_text(json.dumps(draft, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
print(out, out.stat().st_size, "bytes")
