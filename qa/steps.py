"""The way of a new administrator from the first page to the first dashboard, by what the screens show.

Usage: steps.py <address> <output folder> <en|ar> <width> <height> <light|dark> <table|question|postgres|sqlite>.
The sample database is `shop` on 127.0.0.1: MySQL for the first two ways, and the PostgreSQL of SALES_DB_URL for the third. The last way is the
tutorial, docs/try-store.md, on the file its own lines make. The names of the buttons come from the interface's own messages.
"""
import json
import pathlib
import re
import sys
import time

from playwright.sync_api import sync_playwright

base, out, language, width, height, theme, way = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6], sys.argv[7]
out.mkdir(parents=True, exist_ok=True)
SAY = json.loads(pathlib.Path(f"frontend/src/i18n/{language}.json").read_text())
SEEN = """() => {
  const visible = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const say = e => (e.getAttribute('aria-label') || e.innerText || e.value || e.name || '').trim().replace(/\\s+/g, ' ').slice(0, 70);
  const scope = document.querySelector('dialog[open]') || document.querySelector('main') || document.body;
  const controls = [...scope.querySelectorAll('a[href], button, [role=menuitem], select, input, textarea')].filter(visible);
  const size = e => { const b = (e.type === 'radio' || e.type === 'checkbox' ? e.closest('label') || e : e).getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; };
  const words = [...scope.querySelectorAll('h1,h2,h3,p,label,button,a,input,select,span')].filter(e => visible(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim()));
  const active = document.activeElement;
  return {
    address: location.pathname + location.search,
    focus: active && active !== document.body ? `${active.tagName.toLowerCase()} ${say(active)}` : 'none',
    text: scope.innerText.trim().replace(/\\n+/g, ' / ').slice(0, 1200),
    press: controls.map(e => `${e.tagName.toLowerCase()}${e.disabled || e.getAttribute('aria-disabled') === 'true' ? ' (off)' : ''}: ${say(e)} ${size(e).join('x')}`),
    low: controls.filter(e => size(e)[1] < 40).map(e => `${say(e)} ${size(e).join('x')}`),
    smallest: Math.min(...words.map(e => parseFloat(getComputedStyle(e).fontSize))),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scheme: getComputedStyle(document.body).backgroundColor,
  };
}"""


class Walk:
    def __init__(self, page):
        self.page, self.count, self.presses, self.started, self.runs = page, 0, 0, time.time(), []
        page.on("request", lambda r: r.method != "GET" and self.runs.append(f"{r.method} {r.url.split('/api/v1')[-1]}"))

    def look(self, name, large=False):
        self.page.wait_for_timeout(700)
        self.count += 1
        stem = f"{self.count:02d}-{name}"
        self.page.screenshot(path=out / f"{stem}.png")
        seen = self.page.evaluate(SEEN)
        sent, self.runs = self.runs, []
        print(f"\n[{stem}] {seen['address']} after {self.presses} presses, {time.time() - self.started:.0f} s, focus: {seen['focus']}\n  {seen['text'][:700]}\n  can press: {' | '.join(seen['press'])[:1100]}\n  under 40 high: {seen['low'][:12]} smallest text {seen['smallest']} sideways {seen['sideways']} ground {seen['scheme']}\n  sent: {sent}", flush=True)
        if large:
            self.page.evaluate("document.documentElement.style.fontSize = '200%'")
            self.page.wait_for_timeout(500)
            self.page.screenshot(path=out / f"{stem}-200.png", full_page=True)
            print(f"  at 200% text: sideways {self.page.evaluate(SEEN)['sideways']}", flush=True)
            self.page.evaluate("document.documentElement.style.fontSize = ''")
            self.page.wait_for_timeout(300)
        return seen

    def press(self, target):
        self.presses += 1
        target.first.click(timeout=12000)

    def button(self, key, scope="main"):
        inside = self.page.locator(scope)
        return inside.get_by_role("button", name=SAY[key], exact=True).or_(inside.get_by_role("link", name=SAY[key], exact=True))

    def expect(self, key, there=True):
        found = self.page.locator("body").inner_text().find(SAY[key]) >= 0
        print(f"  {'ok' if found == there else 'WRONG'}: {key} {'shown' if found else 'not shown'}", flush=True)


def start(page, w):
    page.goto(base)
    page.wait_for_selector("input[name=password]", timeout=30000)
    page.fill("input[name=email]", "owner@example.com")
    page.fill("input[name=name]", "Sample Owner")
    page.fill("input[name=password]", "a-long-sample-password")
    w.press(page.locator("button[type=submit]"))
    page.wait_for_url(re.compile(r"/$"), timeout=15000)
    page.locator("main a[href='/settings/databases/new']").first.wait_for(timeout=20000)
    w.look("home-first", large=True)
    w.expect("projects.empty")
    w.expect("setup.first_project")
    if way == "question":
        for address, name in (("/data", "data-none"), ("/settings/databases", "databases-none")):
            page.goto(base + address)
            page.locator("main a[href='/settings/databases/new']").first.wait_for(timeout=20000)
            w.look(name)
            w.expect("projects.empty")
        page.goto(base + "/")
        page.locator("main a[href='/settings/databases/new']").first.wait_for(timeout=20000)
        w.presses = 1


FIELDS = {
    "postgres": ["Shop", "SALES_DB_URL", "public"],
    "sqlite": ["Store" if language == "en" else "المتجر", "SALES_DB_FILE"],
}


def add_database(page, w):
    w.press(page.locator("main a[href='/settings/databases/new']"))
    form = page.locator("main form")
    form.wait_for(timeout=15000)
    if way in FIELDS:
        form.locator("select").first.select_option(way)
        page.wait_for_timeout(300)
    for box, value in zip(form.locator("input:not([type=radio]):visible").all(), FIELDS.get(way, ["Shop", "127.0.0.1", None, "shop", "reader", "sample-reader"])):
        if value is not None:
            box.fill(value)
    w.look("database-form")
    w.press(form.locator("button[type=submit]"))
    page.wait_for_url(re.compile(r"/settings/databases/1"), timeout=15000)
    page.wait_for_timeout(1500)
    w.look("database-added")
    if way == "sqlite":
        return
    w.press(w.button("projects.browse"))
    page.locator("main a[href*='/orders']").first.wait_for(timeout=20000)
    w.look("tables")
    if way == "postgres":
        return
    w.press(page.locator("main a[href*='/orders']"))
    page.locator("main a[href*='/editor/new']").first.wait_for(timeout=20000)
    w.look("table")


def ask(page, w):
    w.press(page.locator("main button:visible").filter(has_text=re.compile(re.escape(SAY["builder.fn.count"]))))
    page.wait_for_timeout(500)
    w.press(page.locator("main button:visible").filter(has_text=re.compile("^\\s*status\\s*$")))
    page.wait_for_timeout(500)
    w.look("question")
    w.press(w.button("desk.show_answer"))
    page.locator("main").get_by_text("300").first.wait_for(timeout=20000)


def landed(page, w, name, number="300"):
    page.wait_for_url(re.compile(r"/dashboards/\d+(\?|$)"), timeout=20000)
    page.locator("[data-card]").get_by_text(number).first.wait_for(timeout=20000)
    w.look(name)
    print("  ringed:", page.locator("[data-card][data-found]").count(), flush=True)


def table_way(page, w):
    w.press(page.locator("main a[href*='/editor/new']"))
    page.locator("main form").first.wait_for(timeout=20000)
    w.look("editor", large=True)
    w.expect("builder.note_dashboard")
    ask(page, w)
    w.look("answer")
    w.press(w.button("browse.new_dashboard"))
    page.wait_for_timeout(500)
    w.look("new-dashboard", large=True)
    page.keyboard.type("Sales" if language == "en" else "المبيعات")
    page.keyboard.press("Enter")
    page.wait_for_timeout(1500)
    w.look("dashboard-made")
    w.press(w.button("widgets.save"))
    landed(page, w, "first-dashboard")


def keep_question(page, w, number="300", name=None, asked=True):
    """A question on the screen, saved and put on its first dashboard. A question without a name is asked for one."""
    w.press(w.button("question.save"))
    if asked:
        page.wait_for_timeout(700)
        w.look("save-question")
        if name is not None:
            page.keyboard.type(name)
        page.keyboard.press("Enter")
    page.wait_for_url(re.compile(r"/questions/\d+$"), timeout=20000)
    w.look("question-saved")
    w.press(w.button("question.add_to_board"))
    page.wait_for_timeout(700)
    w.look("add-with-none", large=True)
    w.expect("question.new_board_name")
    page.locator("dialog[open] input").first.click()
    page.keyboard.type("Sales" if language == "en" else "المبيعات")
    page.keyboard.press("Enter")
    landed(page, w, "first-dashboard", number)


def question_way(page, w):
    w.press(page.locator("button[aria-haspopup=menu][popovertarget]:visible"))
    page.wait_for_timeout(300)
    w.look("table-menu")
    w.press(page.locator("[role=menuitem]:visible"))
    page.locator("main form, main button").first.wait_for(timeout=20000)
    page.wait_for_timeout(1500)
    ask(page, w)
    keep_question(page, w)
    page.goto(base + "/questions/1")
    w.button("question.add_to_board").first.wait_for(timeout=20000)
    w.press(w.button("question.add_to_board"))
    page.wait_for_timeout(700)
    w.look("add-with-a-list")
    page.locator("dialog[open] input[type=radio]").first.check(force=True)
    page.wait_for_timeout(400)
    w.look("add-to-a-new-one", large=True)
    page.keyboard.press("Escape")
    page.goto(base + "/")
    page.wait_for_timeout(1500)
    w.look("home-later")


def write_sql(page, w, sql, number, name=None):
    page.locator(".cm-content").first.wait_for(timeout=20000)
    w.look("sql-editor", large=True)
    if name is not None:
        page.locator("main").get_by_role("textbox", name=SAY["question.name"], exact=True).first.fill(name)
    page.locator(".cm-content").first.click()
    page.keyboard.insert_text(sql)
    # On a wide screen the button also shows its keys.
    w.press(page.locator("main").get_by_role("button", name=re.compile("^" + re.escape(SAY["editor.run"]))))
    page.locator("main").get_by_text(number).first.wait_for(timeout=20000)
    w.look("sql-answer")


def postgres_way(page, w):
    """Asked in SQL from the page of the database, and named while it is saved."""
    w.press(w.button("new.sql"))
    write_sql(page, w, "SELECT status, COUNT(*) AS orders FROM orders GROUP BY status ORDER BY status", "300")
    keep_question(page, w, name="Orders by status")


def sqlite_way(page, w):
    """The tutorial's own steps: New, SQL query, a name, the display type, its first query, and its three numbers."""
    w.press(page.get_by_role("button", name=SAY["new.button"], exact=True))
    page.wait_for_timeout(400)
    w.look("new-menu")
    w.press(page.get_by_role("menuitem", name=re.compile(re.escape(SAY["new.sql"]))))
    tutorial = pathlib.Path("docs/try-store.md" if language == "en" else "docs/try-store.ar.md").read_text()
    write_sql(page, w, re.search(r"```sql\n(.*?)```", tutorial, re.S).group(1), "350", name="West sales" if language == "en" else "مبيعات الغربية")
    keep_question(page, w, "350", asked=False)


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=["--no-sandbox"])
    context = browser.new_context(viewport={"width": width, "height": height}, locale="ar-SA" if language == "ar" else "en-US", color_scheme=theme, has_touch=width < 700)
    page = context.new_page()
    page.on("pageerror", lambda error: print("  PAGE ERROR", error, flush=True))
    page.on("console", lambda m: m.type == "error" and print("  CONSOLE", m.text[:300], flush=True))
    w = Walk(page)
    code = 0
    try:
        start(page, w)
        add_database(page, w)
        {"table": table_way, "question": question_way, "postgres": postgres_way, "sqlite": sqlite_way}[way](page, w)
        print(f"\nARRIVED after {w.presses} presses, {time.time() - w.started:.0f} s", flush=True)
    except Exception as error:
        code = 1
        print("STOPPED:", str(error)[:700], flush=True)
        page.screenshot(path=out / "stopped.png")
        print(json.dumps(page.evaluate(SEEN), ensure_ascii=False)[:2500], flush=True)
    browser.close()
sys.exit(code)
