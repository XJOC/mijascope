SELECT d.date,
       t.team_id,
       COALESCE(NULLIF(t.team_alias, ''), t.team_id, 'No team, or deleted') AS team,
       round(sum(d.spend)::numeric, 2) AS spend_usd
FROM "LiteLLM_DailyTeamSpend" d
LEFT JOIN "LiteLLM_TeamTable" t ON t.team_id = d.team_id
WHERE d.date >= to_char((now() AT TIME ZONE 'UTC') - interval '29 days', 'YYYY-MM-DD')
GROUP BY 1, 2, 3
ORDER BY 1, 4 DESC;
