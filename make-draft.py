"""Writes glpi.json, the MijaScope dashboard draft for GLPI's own database."""
import json
import pathlib

FILTERS = {
    "start": {"name": "start", "label": "Start date", "kind": "date", "multiple": False, "allowed_values": []},
    "end": {"name": "end", "label": "End date", "kind": "date", "multiple": False, "allowed_values": []},
    "entity": {"name": "entity", "label": "Entity (name or full name)", "kind": "text", "multiple": False, "allowed_values": []},
}

# A date not chosen falls back to the 90 days that end on the chosen end date or today.
END = "CAST(COALESCE(NULL [[, {{end}}]], CURDATE()) AS DATE)"
FIRST = f"CAST(COALESCE(NULL [[, {{{{start}}}}]], DATE_SUB({END}, INTERVAL 89 DAY)) AS DATE)"
NEXT = f"DATE_ADD({END}, INTERVAL 1 DAY)"

# The chosen entity and everything below it, as GLPI's "see child entities" does.
ENTITY = (
    "[[AND t.entities_id IN (SELECT c.id FROM glpi_entities AS p JOIN glpi_entities AS c "
    "ON c.id = p.id OR LEFT(c.completename, CHAR_LENGTH(p.completename) + 3) = CONCAT(p.completename, ' > ') "
    "WHERE p.name = {{entity}} OR p.completename = {{entity}})]]"
)
LIVE = f"t.is_deleted = 0 {ENTITY}"
# Status numbers of CommonITILObject: everything except Solved (5) and Closed (6) is open.
OPEN = f"{LIVE} AND t.status IN (1, 10, 2, 3, 4)"
OPENED = f"{LIVE} AND t.date >= {FIRST} AND t.date < {NEXT}"
SOLVED = f"{LIVE} AND t.status IN (5, 6) AND t.solvedate >= {FIRST} AND t.solvedate < {NEXT}"

PERSON = "COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.realname, u.firstname)), ''), u.name)"
GROUP_ONLY = (
    "IF(EXISTS (SELECT 1 FROM glpi_groups_tickets AS g WHERE g.tickets_id = t.id AND g.type = 2), "
    "'Group only, no technician', 'Unassigned')"
)


def week_of(column):
    return f"DATE_SUB(DATE({column}), INTERVAL WEEKDAY({column}) DAY)"


TREND = f"""WITH RECURSIVE weeks AS (
  SELECT DATE_SUB({FIRST}, INTERVAL WEEKDAY({FIRST}) DAY) AS week_start
  UNION ALL
  SELECT DATE_ADD(week_start, INTERVAL 7 DAY) FROM weeks WHERE DATE_ADD(week_start, INTERVAL 7 DAY) < {NEXT}
),
opened AS (
  SELECT {week_of('t.date')} AS week_start, COUNT(*) AS n FROM glpi_tickets AS t WHERE {OPENED} GROUP BY 1
),
solved AS (
  SELECT {week_of('t.solvedate')} AS week_start, COUNT(*) AS n FROM glpi_tickets AS t WHERE {SOLVED} GROUP BY 1
)
SELECT CAST(w.week_start AS CHAR) AS `Week`, COALESCE(o.n, 0) AS `Opened`, COALESCE(s.n, 0) AS `Solved`
FROM weeks AS w
LEFT JOIN opened AS o ON o.week_start = w.week_start
LEFT JOIN solved AS s ON s.week_start = w.week_start
ORDER BY w.week_start"""

NOW_F = ["entity"]
PERIOD_F = ["start", "end", "entity"]
DATES = "90 days or chosen dates"

# ref, title, chart, x, y, width, height, filters, sql
CARDS = [
    ("open", "Open tickets now", "kpi", None, [], 6, 1, NOW_F,
     f"SELECT COUNT(*) AS `Open tickets` FROM glpi_tickets AS t WHERE {OPEN}"),
    ("opened", f"Tickets opened ({DATES})", "kpi", None, [], 6, 1, PERIOD_F,
     f"SELECT COUNT(*) AS `Opened` FROM glpi_tickets AS t WHERE {OPENED}"),
    ("solved", f"Tickets solved ({DATES})", "kpi", None, [], 6, 1, PERIOD_F,
     f"SELECT COUNT(*) AS `Solved` FROM glpi_tickets AS t WHERE {SOLVED}"),
    ("on_time", f"Solved on time, % ({DATES})", "kpi", None, [], 6, 1, PERIOD_F,
     "SELECT ROUND(100 * SUM(t.solvedate <= t.time_to_resolve) / NULLIF(COUNT(*), 0), 1) AS `On time %` "
     f"FROM glpi_tickets AS t WHERE {SOLVED} AND t.time_to_resolve IS NOT NULL"),
    ("trend", f"Tickets opened and solved per week ({DATES})", "line", "Week", ["Opened", "Solved"], 16, 2, PERIOD_F, TREND),
    ("status", "Open tickets by status now", "hbar", "Status", ["Open tickets"], 8, 2, NOW_F,
     "SELECT CASE t.status WHEN 1 THEN 'New' WHEN 10 THEN 'Approval' WHEN 2 THEN 'Processing (assigned)' "
     "WHEN 3 THEN 'Processing (planned)' ELSE 'Pending' END AS `Status`, COUNT(*) AS `Open tickets` "
     f"FROM glpi_tickets AS t WHERE {OPEN} GROUP BY t.status ORDER BY FIELD(t.status, 1, 10, 2, 3, 4)"),
    ("priority", "Open tickets by priority now", "hbar", "Priority", ["Open tickets"], 8, 2, NOW_F,
     "SELECT CASE t.priority WHEN 6 THEN 'Major' WHEN 5 THEN 'Very high' WHEN 4 THEN 'High' WHEN 3 THEN 'Medium' "
     "WHEN 2 THEN 'Low' WHEN 1 THEN 'Very low' ELSE 'No priority' END AS `Priority`, COUNT(*) AS `Open tickets` "
     f"FROM glpi_tickets AS t WHERE {OPEN} GROUP BY t.priority ORDER BY t.priority DESC"),
    ("technician", "Open tickets by technician now (top 10)", "hbar", "Technician", ["Open tickets"], 8, 2, NOW_F,
     f"SELECT CASE WHEN u.id IS NULL THEN {GROUP_ONLY} ELSE {PERSON} END AS `Technician`, "
     "COUNT(DISTINCT t.id) AS `Open tickets` FROM glpi_tickets AS t "
     "LEFT JOIN glpi_tickets_users AS a ON a.tickets_id = t.id AND a.type = 2 "
     f"LEFT JOIN glpi_users AS u ON u.id = a.users_id WHERE {OPEN} "
     "GROUP BY u.id, `Technician` ORDER BY `Open tickets` DESC, `Technician` LIMIT 10"),
    ("category", f"Tickets opened by category (top 10, {DATES})", "hbar", "Category", ["Tickets"], 8, 2, PERIOD_F,
     "SELECT COALESCE(c.completename, 'No category') AS `Category`, COUNT(*) AS `Tickets` FROM glpi_tickets AS t "
     f"LEFT JOIN glpi_itilcategories AS c ON c.id = t.itilcategories_id WHERE {OPENED} "
     "GROUP BY t.itilcategories_id, c.completename ORDER BY `Tickets` DESC, `Category` LIMIT 10"),
    ("late", "Late open tickets now, most overdue first (pending left out, up to 50)", "table", None, [], 24, 3, NOW_F,
     "SELECT t.id AS `Number`, COALESCE(NULLIF(t.name, ''), 'No title') AS `Title`, "
     "COALESCE(c.completename, 'No category') AS `Category`, "
     f"COALESCE((SELECT GROUP_CONCAT({PERSON} ORDER BY u.realname, u.firstname SEPARATOR ', ') "
     "FROM glpi_tickets_users AS a JOIN glpi_users AS u ON u.id = a.users_id "
     f"WHERE a.tickets_id = t.id AND a.type = 2), {GROUP_ONLY}) AS `Technician`, "
     "TIMESTAMPDIFF(DAY, t.time_to_resolve, NOW()) AS `Days late` "
     "FROM glpi_tickets AS t LEFT JOIN glpi_itilcategories AS c ON c.id = t.itilcategories_id "
     f"WHERE {LIVE} AND t.status IN (1, 10, 2, 3) AND t.time_to_resolve < NOW() "
     "ORDER BY t.time_to_resolve, t.id LIMIT 50"),
]


def build():
    questions, placements = [], []
    for position, (ref, title, chart, x, y, width, height, names, sql) in enumerate(CARDS):
        questions.append({
            "ref": ref, "title": title, "chart_type": chart, "sql_query": sql,
            "builder": None, "rows_sql": None,
            "visual_config": {"x": x, "y": y, "money": []},
            "filters": [FILTERS[name] for name in names],
        })
        placements.append({"dashboard_ref": "glpi", "question_ref": ref, "tab_id": None,
                           "position": position, "width": width, "height": height})
    return {
        "version": 1, "grid": 24, "engine": "mysql",
        "dashboard": {
            "ref": "glpi", "title": "GLPI helpdesk",
            "description": (
                "Tickets outside the trash. Cards with \"now\" show the state at this moment and ignore the dates. "
                "The others count the last 90 days, or the dates you choose. On time means solved no later than "
                "the ticket's time to resolve; tickets without one are left out. A ticket with several technicians "
                "counts once for each of them. Entity includes its child entities."
            ),
            "filters": list(FILTERS.values()),
        },
        "questions": questions,
        "placements": placements,
    }


if __name__ == "__main__":
    out = pathlib.Path(__file__).with_name("glpi.json")
    out.write_text(json.dumps(build(), indent=2) + "\n", encoding="utf-8")
