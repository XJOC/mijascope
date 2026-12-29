"""The way of a new administrator from the first page to the first dashboard, as the screens lead them.

Usage: steps.py <address> <output folder> <en|ar>. The sample database is `shop` on host `mysql`.
Every picture has a text file beside it with what can be pressed on that screen.
"""
import json
import pathlib
import re
import sys
import time

from playwright.sync_api import sync_playwright

base, out, language = sys.argv[1], pathlib.Path(sys.argv[2]) / sys.argv[3], sys.argv[3]
out.mkdir(parents=True, exist_ok=True)
SEEN = """() => {
  const visible = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const say = e => (e.getAttribute('aria-label') || e.innerText || e.value || '').trim().replace(/\\s+/g, ' ').slice(0, 90);
  return {
    address: location.pathname + location.search,
    main: (document.querySelector('main') || document.body).innerText.trim().replace(/\\n+/g, ' / ').slice(0, 900),
    press: [...document.querySelectorAll('a[href], button, [role=menuitem], select, input, textarea')].filter(visible)
      .map(e => `${e.tagName.toLowerCase()}${e.getAttribute('aria-disabled') === 'true' ? ' (off)' : ''}: ${say(e) || e.name || e.placeholder}`),
  };
}"""


class Walk:
    def __init__(self, page):
        self.page, self.count, self.presses, self.started = page, 0, 0, time.time()

    def look(self, name, settle=True):
        if settle:
            try:
                self.page.wait_for_load_state("networkidle", timeout=6000)
            except Exception:
                pass
        self.count += 1
        stem = f"{self.count:02d}-{name}"
        self.page.screenshot(path=out / f"{stem}.png")
        seen = self.page.evaluate(SEEN)
        (out / f"{stem}.json").write_text(json.dumps(seen, ensure_ascii=False, indent=1))
        print(f"\n[{stem}] {seen['address']} after {self.presses} presses\n  {seen['main'][:600]}\n  can press: {' | '.join(seen['press'])[:900]}", flush=True)
        return seen

    def press(self, target):
        self.presses += 1
        target.first.click(timeout=8000)


def sign_up(page, w):
    page.goto(base)
    page.wait_for_selector("input[name=password]")
    page.fill("input[name=email]", "owner@example.com")
    page.fill("input[name=name]", "Sample Owner")
    page.fill("input[name=password]", "a-long-sample-password")
    w.press(page.locator("button[type=submit]"))
    page.wait_for_url(re.compile(r"/$"), timeout=9000)


def either(*words):
    return re.compile("^(" + "|".join(words) + ")$")


def add_database(page, w):
    page.goto(base + "/settings/databases/new")
    form = page.locator("main form")
    form.wait_for()
    for box, value in zip(form.locator("input:not([type=radio])").all(), ["Shop", "mysql", None, "shop", "reader", "sample-reader"]):
        if value is not None:
            box.fill(value)
    w.press(form.locator("button[type=submit]"))
    page.wait_for_url(re.compile(r"/settings/databases/1"), timeout=9000)


def walk(page):
    """From a table to a saved question and a dashboard, first without a project."""
    w = Walk(page)
    sign_up(page, w)
    add_database(page, w)
    page.goto(base + "/data/1/orders")
    ask = page.locator("main a").filter(has_text=either("Ask a question from this table", "اسأل سؤالًا من هذا الجدول", ".*سؤال.*الجدول.*"))
    ask.first.wait_for()
    w.press(ask)
    time.sleep(2)
    w.look("question")
    save = page.locator("button").filter(has_text=either("Save question", "احفظ السؤال", "حفظ السؤال"))
    print("  save buttons:", save.count())
    if save.count():
        w.press(save)
        time.sleep(1)
        w.look("question-save-without-a-project")
    page.goto(base + "/")
    w.press(page.locator("main button").filter(has_text=re.compile("New project|مشروع جديد")))
    page.keyboard.type("Shop")
    page.keyboard.press("Enter")
    page.wait_for_url(re.compile(r"/folders/"), timeout=9000)
    w.look("project-with-a-database")
    page.goto(base + "/data/1/orders")
    ask.first.wait_for()
    w.press(ask)
    time.sleep(2)
    w.look("question-with-a-project")
    return w


with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=["--no-sandbox"])
    context = browser.new_context(viewport={"width": 1280, "height": 800}, locale="ar-SA" if language == "ar" else "en-US")
    page = context.new_page()
    page.on("pageerror", lambda error: print("  PAGE ERROR", error))
    try:
        walk(page)
    except Exception as error:
        print("STOPPED:", str(error)[:600])
        page.screenshot(path=out / "stopped.png")
        print(page.evaluate(SEEN))
    browser.close()
