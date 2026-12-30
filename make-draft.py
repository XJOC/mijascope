"""Writes glpi.json, the MijaScope dashboard draft for GLPI's own database."""
import json
import pathlib

FILTERS = {
    "start": {"name": "start", "label": "Start date", "kind": "date", "multiple": False, "allowed_values": [], "range_to": "end"},
    "end": {"name": "end", "label": "End date", "kind": "date", "multiple": False, "allowed_values": []},
    "entity": {"name": "entity", "label": "Entity (name or full name)", "kind": "text", "multiple": False, "allowed_values": []},
}

def plain(text):
    """GLPI 10, and databases upgraded from it, keep & < > in names as HTML codes."""
    return f"REPLACE(REPLACE(REPLACE({text}, '&#62;', '>'), '&#60;', '<'), '&#38;', '&')"


# The chosen entity and everything below it, as GLPI's "see child entities" does.
ENTITY = (
    "[[AND t.entities_id IN (SELECT c.id FROM glpi_entities AS p JOIN glpi_entities AS c "
    f"ON c.id = p.id OR LEFT({plain('c.completename')}, CHAR_LENGTH({plain('p.completename')}) + 3) "
    f"= CONCAT({plain('p.completename')}, ' > ') "
    f"WHERE {plain('p.name')} = {{{{entity}}}} OR {plain('p.completename')} = {{{{entity}}}})]]"
)
LIVE = f"t.is_deleted = 0 {ENTITY}"
# Status numbers of CommonITILObject: everything except Solved (5) and Closed (6) is open.
OPEN = f"{LIVE} AND t.status IN (1, 10, 2, 3, 4)"
# With no period chosen both blocks drop out and the card covers all time.
UNTIL = "DATE_ADD(CAST({{end}} AS DATE), INTERVAL 1 DAY)"
OPENED = f"{LIVE} [[AND t.date >= CAST({{{{start}}}} AS DATE)]] [[AND t.date < {UNTIL}]]"
SOLVED = (
    f"{LIVE} AND t.status IN (5, 6) AND t.solvedate IS NOT NULL "
    f"[[AND t.solvedate >= CAST({{{{start}}}} AS DATE)]] [[AND t.solvedate < {UNTIL}]]"
)

PERSON = "COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.realname, u.firstname)), ''), u.name)"
GROUP_ONLY = (
    "IF(EXISTS (SELECT 1 FROM glpi_groups_tickets AS g WHERE g.tickets_id = t.id AND g.type = 2), "
    "'Group only', 'Unassigned')"
)


def week_of(column):
    return f"DATE_SUB(DATE({column}), INTERVAL WEEKDAY({column}) DAY)"


# The weekly chart shows at most 26 weeks of the period and stops before the running
# week, unless the chosen period lies inside that week. The bounds are worked out in
# steps: written as one expression they nest too deeply for MijaScope to accept.
END = "CAST(COALESCE(NULL [[, {{end}}]], CURDATE()) AS DATE)"
START = "CAST(COALESCE(NULL [[, {{start}}]], '1970-01-02') AS DATE)"
MONDAY = week_of("CURDATE()")


def per_week(column, cards):
    return (f"SELECT {week_of('t.' + column)} AS week_start, COUNT(*) AS n FROM glpi_tickets AS t "
            f"JOIN shown AS s ON t.{column} >= s.first_day AND t.{column} < s.next_day WHERE {cards} GROUP BY 1")


TREND = f"""WITH RECURSIVE chosen AS (
  SELECT {START} AS start_day, {END} AS end_day
),
upto AS (
  SELECT start_day, IF(end_day >= CURDATE() AND start_day < {MONDAY}, {MONDAY}, DATE_ADD(end_day, INTERVAL 1 DAY)) AS next_day FROM chosen
),
latest AS (
  SELECT start_day, next_day, DATE_SUB(next_day, INTERVAL 1 DAY) AS last_day FROM upto
),
shown AS (
  SELECT GREATEST(start_day, DATE_SUB({week_of('last_day')}, INTERVAL 25 WEEK)) AS first_day, next_day FROM latest
),
weeks AS (
  SELECT {week_of('first_day')} AS week_start, next_day FROM shown
  UNION ALL
  SELECT DATE_ADD(week_start, INTERVAL 7 DAY), next_day FROM weeks WHERE DATE_ADD(week_start, INTERVAL 7 DAY) < next_day
),
opened AS (
  {per_week('date', OPENED)}
),
solved AS (
  {per_week('solvedate', SOLVED)}
)
SELECT CAST(w.week_start AS CHAR) AS `Week`, COALESCE(o.n, 0) AS `Opened`, COALESCE(s.n, 0) AS `Solved`
FROM weeks AS w
LEFT JOIN opened AS o ON o.week_start = w.week_start
LEFT JOIN solved AS s ON s.week_start = w.week_start
ORDER BY w.week_start"""

NOW_F = ["entity"]
PERIOD_F = ["start", "end", "entity"]

# ref, title, chart, x, y, width, height, filters, sql
CARDS = [
    ("open", "Open tickets now", "kpi", None, [], 6, 1, NOW_F,
     f"SELECT COUNT(*) AS `Open tickets` FROM glpi_tickets AS t WHERE {OPEN}"),
    ("opened", "Tickets opened", "kpi", None, [], 6, 1, PERIOD_F,
     f"SELECT COUNT(*) AS `Opened` FROM glpi_tickets AS t WHERE {OPENED}"),
    ("solved", "Tickets solved", "kpi", None, [], 6, 1, PERIOD_F,
     f"SELECT COUNT(*) AS `Solved` FROM glpi_tickets AS t WHERE {SOLVED}"),
    ("on_time", "Solved on time (%)", "kpi", None, [], 6, 1, PERIOD_F,
     "SELECT ROUND(100 * SUM(t.solvedate <= t.time_to_resolve) / NULLIF(COUNT(*), 0), 1) AS `On time %` "
     f"FROM glpi_tickets AS t WHERE {SOLVED} AND t.time_to_resolve IS NOT NULL HAVING COUNT(*) > 0"),
    ("trend", "Opened and solved per week (up to 26 weeks)", "line", "Week", ["Opened", "Solved"], 16, 2, PERIOD_F, TREND),
    ("status", "Open tickets by status", "hbar", "Status", ["Open tickets"], 8, 2, NOW_F,
     "SELECT CASE t.status WHEN 1 THEN 'New' WHEN 10 THEN 'Approval' WHEN 2 THEN 'Processing (assigned)' "
     "WHEN 3 THEN 'Processing (planned)' ELSE 'Pending' END AS `Status`, COUNT(*) AS `Open tickets` "
     f"FROM glpi_tickets AS t WHERE {OPEN} GROUP BY t.status ORDER BY FIELD(t.status, 1, 10, 2, 3, 4)"),
    ("priority", "Open tickets by priority", "hbar", "Priority", ["Open tickets"], 8, 3, NOW_F,
     "SELECT CASE t.priority WHEN 6 THEN 'Major' WHEN 5 THEN 'Very high' WHEN 4 THEN 'High' WHEN 3 THEN 'Medium' "
     "WHEN 2 THEN 'Low' WHEN 1 THEN 'Very low' ELSE 'No priority' END AS `Priority`, COUNT(*) AS `Open tickets` "
     f"FROM glpi_tickets AS t WHERE {OPEN} GROUP BY t.priority ORDER BY t.priority DESC"),
    ("technician", "Open tickets by technician", "table", None, [], 8, 3, NOW_F,
     f"SELECT CASE WHEN u.id IS NULL THEN {GROUP_ONLY} ELSE {plain(PERSON)} END AS `Technician`, "
     "COUNT(DISTINCT t.id) AS `Open`, "
     "COUNT(DISTINCT CASE WHEN t.status <> 4 AND t.time_to_resolve < NOW() THEN t.id END) AS `Late` "
     "FROM glpi_tickets AS t "
     "LEFT JOIN glpi_tickets_users AS a ON a.tickets_id = t.id AND a.type = 2 "
     f"LEFT JOIN glpi_users AS u ON u.id = a.users_id WHERE {OPEN} "
     "GROUP BY u.id, `Technician` ORDER BY `Open` DESC, `Technician` LIMIT 100"),
    ("category", "Tickets opened by category", "hbar", "Category", ["Tickets"], 8, 3, PERIOD_F,
     f"SELECT IF(r.place <= 7, {plain('r.name')}, 'Other categories') AS `Category`, CAST(SUM(r.n) AS UNSIGNED) AS `Tickets` FROM ("
     "SELECT COALESCE(c.completename, 'No category') AS name, COUNT(*) AS n, "
     "ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, COALESCE(c.completename, 'No category')) AS place "
     f"FROM glpi_tickets AS t LEFT JOIN glpi_itilcategories AS c ON c.id = t.itilcategories_id WHERE {OPENED} "
     "GROUP BY t.itilcategories_id, c.completename) AS r GROUP BY `Category` ORDER BY MIN(r.place)"),
    ("late", "Most overdue open tickets", "table", None, [], 24, 3, NOW_F,
     "SELECT t.id AS `Number`, TIMESTAMPDIFF(DAY, t.time_to_resolve, NOW()) AS `Days late`, "
     f"""{plain("COALESCE(NULLIF(t.name, ''), 'No title')")} AS `Title`, """
     f"""{plain("COALESCE(c.completename, 'No category')")} AS `Category`, """
     f"COALESCE((SELECT GROUP_CONCAT({plain(PERSON)} ORDER BY u.realname, u.firstname SEPARATOR ', ') "
     "FROM glpi_tickets_users AS a JOIN glpi_users AS u ON u.id = a.users_id "
     f"WHERE a.tickets_id = t.id AND a.type = 2), {GROUP_ONLY}) AS `Technician` "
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
            "description": "Open-ticket cards show the state now. The others follow the period.",
            "filters": list(FILTERS.values()),
        },
        "questions": questions,
        "placements": placements,
    }


if __name__ == "__main__":
    out = pathlib.Path(__file__).with_name("glpi.json")
    out.write_text(json.dumps(build(), indent=2) + "\n", encoding="utf-8")
