"""Writes snipeit.json, the MijaScope dashboard draft for Snipe-IT's own database."""
import json
import pathlib

FILTERS = {
    "start": {"name": "start", "label": "Start date", "kind": "date", "multiple": False, "allowed_values": [], "range_to": "end"},
    "end": {"name": "end", "label": "End date", "kind": "date", "multiple": False, "allowed_values": []},
    "company": {"name": "company", "label": "Company", "kind": "text", "multiple": False, "allowed_values": []},
}

CHOSEN = "(SELECT id FROM companies WHERE name = {{company}})"
ASSET = f"a.deleted_at IS NULL [[AND a.company_id IN {CHOSEN}]]"
# Snipe-IT's own lists and front page leave archived statuses out. NOT IN keeps the
# large case a single pass over assets instead of a lookup per status.
KEPT = "a.status_id NOT IN (SELECT id FROM status_labels WHERE archived = 1 OR deleted_at IS NOT NULL)"
STATUS = "JOIN status_labels AS s ON s.id = a.status_id AND s.deleted_at IS NULL"
ITEM = "COALESCE(NULLIF(a.name, ''), m.name, 'No name')"
PLACE = "COALESCE(l.name, 'No location')"
NAMED = "LEFT JOIN models AS m ON m.id = a.model_id LEFT JOIN locations AS l ON l.id = a.location_id"
# The same date Snipe-IT itself works out: month ends stay month ends.
ENDS = "DATE_ADD(a.purchase_date, INTERVAL a.warranty_months MONTH)"
FREE = "SUM(t.assigned_to IS NULL AND t.asset_id IS NULL AND t.unreassignable_seat = 0)"


def month_of(column):
    return f"DATE_SUB(DATE({column}), INTERVAL DAYOFMONTH({column}) - 1 DAY)"


# Up to 12 months of the period, without the running month when the period reaches
# beyond it. With no period chosen both values fall back to all time. The bounds are
# worked out in steps: one long expression nests too deeply for MijaScope.
PER_MONTH = f"""WITH RECURSIVE chosen AS (
  SELECT CAST(COALESCE(NULL [[, {{{{start}}}}]], '1970-01-02') AS DATE) AS start_day,
    CAST(COALESCE(NULL [[, {{{{end}}}}]], CURDATE()) AS DATE) AS end_day
),
upto AS (
  SELECT start_day, IF(end_day >= CURDATE() AND start_day < {month_of('CURDATE()')}, {month_of('CURDATE()')}, DATE_ADD(end_day, INTERVAL 1 DAY)) AS next_day FROM chosen
),
latest AS (
  SELECT start_day, next_day, DATE_SUB(next_day, INTERVAL 1 DAY) AS last_day FROM upto
),
shown AS (
  SELECT GREATEST(start_day, DATE_SUB({month_of('last_day')}, INTERVAL 11 MONTH)) AS first_day, next_day FROM latest
),
months AS (
  SELECT {month_of('first_day')} AS month_start, next_day FROM shown
  UNION ALL
  SELECT DATE_ADD(month_start, INTERVAL 1 MONTH), next_day FROM months WHERE DATE_ADD(month_start, INTERVAL 1 MONTH) < next_day
),
done AS (
  SELECT {month_of('x.action_date')} AS month_start, COUNT(*) AS n FROM action_logs AS x
  JOIN shown AS s ON x.action_date >= s.first_day AND x.action_date < s.next_day
  JOIN assets AS a ON a.id = x.item_id
  WHERE x.action_type = 'checkout' AND x.item_type LIKE 'App_Models_Asset' AND x.deleted_at IS NULL [[AND a.company_id IN {CHOSEN}]]
  GROUP BY 1
)
SELECT LEFT(CAST(w.month_start AS CHAR), 7) AS `Month`, COALESCE(d.n, 0) AS `Check-outs`
FROM months AS w LEFT JOIN done AS d ON d.month_start = w.month_start
ORDER BY w.month_start"""

NOW_F = ["company"]
PERIOD_F = ["start", "end", "company"]

# ref, title, chart, x, y, width, height, filters, sql
CARDS = [
    ("total", "Assets", "kpi", None, [], 6, 1, NOW_F,
     f"SELECT COUNT(*) AS `Assets` FROM assets AS a WHERE {ASSET} AND {KEPT}"),
    ("out", "Checked out now", "kpi", None, [], 6, 1, NOW_F,
     f"SELECT COUNT(*) AS `Checked out` FROM assets AS a WHERE {ASSET} AND a.assigned_to IS NOT NULL"),
    ("ready", "Ready to deploy", "kpi", None, [], 6, 1, NOW_F,
     f"SELECT COUNT(*) AS `Ready` FROM assets AS a {STATUS} WHERE {ASSET} AND a.assigned_to IS NULL "
     "AND s.deployable = 1 AND s.pending = 0 AND s.archived = 0"),
    ("held", "Pending or undeployable", "kpi", None, [], 6, 1, NOW_F,
     f"SELECT COUNT(*) AS `Assets` FROM assets AS a {STATUS} WHERE {ASSET} AND s.deployable = 0 AND s.archived = 0"),
    ("warranty", "Warranties ending in the next 90 days", "table", None, [], 12, 3, NOW_F,
     # The 100 rows are picked first; names are looked up only for those.
     f"SELECT a.asset_tag AS `Asset tag`, {ITEM} AS `Item`, {PLACE} AS `Location`, CAST(w.ends AS CHAR) AS `Ends`, "
     "DATEDIFF(w.ends, CURDATE()) AS `Days left` FROM ("
     f"SELECT a.id, {ENDS} AS ends FROM assets AS a WHERE {ASSET} AND {KEPT} AND a.warranty_months > 0 "
     f"AND {ENDS} BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 90 DAY) ORDER BY ends, a.id LIMIT 100"
     f") AS w JOIN assets AS a ON a.id = w.id {NAMED} ORDER BY w.ends, w.id"),
    ("audits", "Audits overdue", "table", None, [], 12, 3, NOW_F,
     f"SELECT a.asset_tag AS `Asset tag`, {ITEM} AS `Item`, {PLACE} AS `Location`, "
     "CAST(DATE(a.next_audit_date) AS CHAR) AS `Due`, DATEDIFF(CURDATE(), a.next_audit_date) AS `Days late` "
     f"FROM assets AS a {STATUS} AND s.archived = 0 {NAMED} "
     f"WHERE {ASSET} AND a.archived = 0 AND a.next_audit_date < CURDATE() ORDER BY a.next_audit_date, a.id LIMIT 100"),
    ("status", "Assets by status", "hbar", "Status", ["Assets"], 8, 2, NOW_F,
     "SELECT COALESCE(s.name, 'No status') AS `Status`, COUNT(*) AS `Assets` FROM assets AS a "
     f"LEFT JOIN status_labels AS s ON s.id = a.status_id WHERE {ASSET} GROUP BY s.id, s.name "
     "ORDER BY COUNT(*) DESC, `Status` LIMIT 20"),
    ("category", "Assets by category", "hbar", "Category", ["Assets"], 8, 2, NOW_F,
     "SELECT IF(r.place <= 7, r.name, 'Other categories') AS `Category`, CAST(SUM(r.n) AS UNSIGNED) AS `Assets` FROM ("
     "SELECT COALESCE(c.name, 'No category') AS name, COUNT(*) AS n, "
     "ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, COALESCE(c.name, 'No category')) AS place "
     "FROM assets AS a LEFT JOIN models AS m ON m.id = a.model_id LEFT JOIN categories AS c ON c.id = m.category_id "
     f"WHERE {ASSET} AND {KEPT} GROUP BY c.id, c.name) AS r GROUP BY `Category` ORDER BY MIN(r.place)"),
    ("value", "Purchase cost by currency", "table", None, [], 8, 2, NOW_F,
     "SELECT COALESCE(NULLIF(l.currency, ''), d.default_currency, 'Not set') AS `Currency`, COUNT(*) AS `Assets`, "
     "ROUND(SUM(a.purchase_cost), 2) AS `Purchase cost` FROM assets AS a "
     "LEFT JOIN locations AS l ON l.id = a.location_id "
     "CROSS JOIN (SELECT default_currency FROM settings ORDER BY id LIMIT 1) AS d "
     f"WHERE {ASSET} AND {KEPT} AND a.purchase_cost IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1"),
    ("checkouts", "Check-outs per month (up to 12 months)", "bar", "Month", ["Check-outs"], 12, 2, PERIOD_F, PER_MONTH),
    ("licences", "Licences with 10% or fewer seats free", "table", None, [], 12, 2, NOW_F,
     f"SELECT l.name AS `Licence`, l.seats AS `Seats`, CAST({FREE} AS UNSIGNED) AS `Free` FROM licenses AS l "
     "JOIN license_seats AS t ON t.license_id = l.id AND t.deleted_at IS NULL WHERE l.deleted_at IS NULL "
     "AND (l.expiration_date IS NULL OR l.expiration_date > CURDATE()) "
     "AND (l.termination_date IS NULL OR l.termination_date > CURDATE()) "
     f"[[AND l.company_id IN {CHOSEN}]] GROUP BY l.id, l.name, l.seats HAVING {FREE} <= l.seats * 0.1 "
     f"ORDER BY {FREE}, l.name LIMIT 100"),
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
        placements.append({"dashboard_ref": "snipeit", "question_ref": ref, "tab_id": None,
                           "position": position, "width": width, "height": height})
    return {
        "version": 1, "grid": 24, "engine": "mysql",
        "dashboard": {
            "ref": "snipeit", "title": "Snipe-IT assets",
            "description": "Archived assets show only under Assets by status. The period applies to check-outs.",
            "filters": list(FILTERS.values()),
        },
        "questions": questions,
        "placements": placements,
    }


if __name__ == "__main__":
    out = pathlib.Path(__file__).with_name("snipeit.json")
    out.write_text(json.dumps(build(), indent=2) + "\n", encoding="utf-8")
