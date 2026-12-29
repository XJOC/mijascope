"""Installs the app from 1Panel's own screens, then uses it the way its user does:
an account, a MySQL and a PostgreSQL database, a changed parameter, a restart.

Usage: panel.py <address of the app>
"""

import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import expect, sync_playwright

APP = sys.argv[1]
PANEL = f"http://127.0.0.1:{os.environ['PANEL_PORT']}"
ACCOUNT = {"name": "Sample Owner", "email": "owner@example.com", "password": "a-long-sample-password"}
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)
expect.set_options(timeout=20_000)


def say(text):
    print(f"{time.strftime('%H:%M:%S')} {text}", flush=True)


def shot(page, name):
    page.screenshot(path=shots / f"{name}.png")


def docker(*words):
    return subprocess.run(["docker", *words], capture_output=True, text=True, check=True).stdout.strip()


def container():
    """The app's container, or None while there is none."""
    ids = docker("ps", "-aq", "--no-trunc", "--filter", "ancestor=" + os.environ["IMAGE"]).split()
    return json.loads(docker("inspect", ids[0]))[0] if ids else None


def wait_for(what, seconds, found):
    start = time.monotonic()
    while time.monotonic() - start < seconds:
        value = found()
        if value:
            say(f"{what}: {time.monotonic() - start:.1f} s")
            return value
        time.sleep(0.5)
    sys.exit(f"{what}: not within {seconds} s\n{docker('ps', '-a')}")


def ready(changed_from=None):
    """Answers the container once the app in it answers, and it is another run than the one given."""
    found = container()
    if not found or not found["State"]["Running"] or changed_from == run_of(found):
        return None
    try:
        with urllib.request.urlopen(APP + "/api/v1/health", timeout=2) as answer:
            return found if answer.status == 200 else None
    except OSError:
        return None


def run_of(found):
    return found["Id"], found["State"]["StartedAt"]


def sign_in_to_panel(chrome, language=None):
    page = chrome.new_page(viewport={"width": 1440, "height": 1000}, locale="en-US")
    page.goto(f"{PANEL}/{os.environ['PANEL_ENTRANCE']}")
    page.locator("input[name=username]").wait_for()
    page.wait_for_timeout(1500)
    if page.locator("a.agree, img[alt='Captcha']").count():
        sys.exit("the panel asks for something that only a person may answer")
    if language:
        page.locator(".el-dropdown").first.hover()
        page.get_by_text(language, exact=True).click()
    page.locator("input[name=username]").fill(os.environ["PANEL_USERNAME"])
    page.locator("input[name=password]").fill(os.environ["PANEL_PASSWORD"])
    page.locator(".login-button").click()
    page.locator("input[name=password]").wait_for(state="detached")
    return page


def item(page, label):
    return page.locator(".el-form-item", has_text=label).last


def in_store(page, search):
    page.goto(PANEL + "/apps/all")
    box = page.get_by_placeholder(search, exact=True)
    box.wait_for()
    box.fill("MijaScope")
    box.press("Enter")
    page.wait_for_timeout(1500)
    return page.locator(".app", has_text="MijaScope")


def install(page):
    page.goto(PANEL + "/apps/all")
    page.get_by_role("button", name="Sync Local App").click()
    page.wait_for_timeout(5000)
    shot(page, "1-sync-local")
    for _ in range(20):
        card = in_store(page, "Search")
        if card.count():
            break
        page.wait_for_timeout(3000)
    else:
        shot(page, "no-card")
        sys.exit("the app is not in the store after the sync")
    say("the store shows the app: " + " | ".join(card.first.inner_text().split("\n")))
    shot(page, "2-store-card")
    card.first.get_by_role("button", name="Install").click()
    item(page, "Address people open").locator("input").fill(APP)
    page.locator(".el-checkbox", has_text="External access").click()
    page.wait_for_timeout(500)
    shot(page, "3-install-form")
    page.locator(".el-drawer__footer").get_by_role("button", name="Confirm").click()
    found = wait_for("installed and answering", 180, ready)
    page.wait_for_timeout(3000)
    shot(page, "4-install-log")
    return found


def change_parameter(page, label, value):
    page.goto(PANEL + "/apps/installed")
    page.get_by_role("button", name="Parameters").click()
    page.locator(".el-drawer").get_by_role("button", name="Edit").click()
    item(page, label).locator("input").fill(value)
    shot(page, "7-parameters")
    page.locator(".el-drawer__footer").get_by_role("button", name="Confirm").click()
    page.locator(".el-message-box").get_by_role("button", name="Confirm").click()


def restart(page):
    page.goto(PANEL + "/apps/installed")
    page.get_by_role("button", name="Restart").click()
    page.locator(".el-message-box").get_by_role("button", name="Confirm").click()


def still_signed_in(page, after):
    page.goto(APP + "/")
    page.reload(wait_until="networkidle")
    status = page.evaluate("fetch('/api/v1/auth/me').then(answer => answer.status)")
    say(f"signed in {after}: {status}")
    if status != 200:
        shot(page, "signed-out")
        sys.exit(1)


def add_database(page, name, kind, values, table, picture):
    page.goto(APP + "/settings/databases/new")
    page.get_by_label("Name", exact=True).fill(name)
    if kind:
        page.get_by_label("Database type", exact=True).select_option(kind)
    for label, value in values.items():
        page.get_by_label(label, exact=True).fill(value)
    page.get_by_role("button", name="Add database").click()
    expect(page.get_by_text("Database added, and the connection works.")).to_be_visible()
    page.get_by_role("link", name="Browse its tables").click()
    expect(page.get_by_text(table, exact=True).first).to_be_visible()
    say(f"{name}: connected, and its table {table} is listed")
    shot(page, picture)


with sync_playwright() as playwright:
    chrome = playwright.chromium.launch(channel="chrome")
    panel = sign_in_to_panel(chrome)
    panel.wait_for_timeout(3000)
    shot(panel, "0-panel")
    first = install(panel)
    print(json.dumps({"user": first["Config"]["User"], "ports": first["HostConfig"]["PortBindings"],
                      "mounts": [mount["Source"] for mount in first["Mounts"]], "networks": list(first["NetworkSettings"]["Networks"])}))
    pathlib.Path("data-folder").write_text(first["Mounts"][0]["Source"])

    person = chrome.new_page(viewport={"width": 1440, "height": 900}, locale="en-US")
    person.goto(APP)
    for name, value in ACCOUNT.items():
        person.locator(f"input[name={name}]").fill(value)
    person.locator("button[type=submit]").click()
    person.wait_for_url(APP + "/")
    still_signed_in(person, "after the account was made and the page reloaded")
    shot(person, "5-first-screen")
    add_database(person, "Shop on MySQL", None, {
        "Host": "1Panel-mysql-sample", "Port": "3306", "Database name": "shop", "User": "reader",
        "Password": os.environ["DB_PASSWORD"],
    }, "orders", "6-mysql")

    change_parameter(panel, "PostgreSQL connection URL",
                     f"postgres://reader:{os.environ['DB_PASSWORD']}@1Panel-postgresql-sample:5432/sales")
    second = wait_for("rebuilt with the new parameter and answering", 120, lambda: ready(run_of(first)))
    still_signed_in(person, "after the parameter changed")
    add_database(person, "Sales on PostgreSQL", "postgres", {
        "Environment variable name for the connection URL": "POSTGRES_DB_URL", "Schema name": "public",
    }, "invoices", "8-postgresql")

    restart(panel)
    wait_for("restarted and answering", 120, lambda: ready(run_of(second)))
    still_signed_in(person, "after a restart from the panel")
    person.goto(APP + "/settings/databases")
    for name in ("Shop on MySQL", "Sales on PostgreSQL"):
        expect(person.get_by_text(name).first).to_be_visible()
    say("both databases are still there")
    shot(person, "9-databases")
    panel.goto(PANEL + "/apps/installed")
    panel.wait_for_timeout(3000)
    shot(panel, "10-installed")

    chinese = sign_in_to_panel(chrome, "中文(简体)")
    card = in_store(chinese, "搜索")
    shot(chinese, "11-store-card-zh")
    card.first.get_by_role("button", name="安装").click()
    chinese.get_by_text("浏览器访问地址").wait_for()
    chinese.wait_for_timeout(1500)
    shot(chinese, "12-install-form-zh")
    chinese.keyboard.press("Escape")
    chrome.close()
