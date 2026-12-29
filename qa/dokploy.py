"""Installs the MijaScope template on a real Dokploy, the way a person does it.

Usage: dokploy.py <template address>
Dokploy must listen on localhost:3000, freshly installed and without an admin.
"""

import json
import pathlib
import re
import subprocess
import sys
import time

from playwright.sync_api import TimeoutError as Timeout
from playwright.sync_api import sync_playwright

SOURCE = sys.argv[1]
DOKPLOY = "http://localhost:3000"
ACCOUNT = {"email": "owner@example.com", "password": "a-long-sample-password"}
# Dokploy asks for a capital letter, a number and a symbol.
DOKPLOY_PASSWORD = "A-long-sample-password-1"
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)
failed = False
started = time.monotonic()


def say(step, words):
    print(f"{time.monotonic() - started:6.1f} s | {step} | {words}", flush=True)


def docker(*words):
    return subprocess.run(["docker", *words], capture_output=True, text=True, check=True).stdout.strip()


def container():
    """The app's container, as (id, start time)."""
    found = docker("ps", "--filter", "ancestor=" + IMAGE, "--format", "{{.ID}}").split()
    return (found[0], docker("inspect", "-f", "{{.State.StartedAt}}", found[0])) if found else None


def register(page):
    page.goto(f"{DOKPLOY}/register")
    page.get_by_label("First name").fill("Sample")
    page.get_by_label("Last name").fill("Owner")
    page.get_by_label("Email").fill(ACCOUNT["email"])
    page.get_by_label("Password", exact=True).fill(DOKPLOY_PASSWORD)
    page.get_by_label("Confirm password").fill(DOKPLOY_PASSWORD)
    page.get_by_role("button", name="Register").click()
    # A new server opens a short tour before the projects.
    page.get_by_role("button", name="Skip").click()
    page.get_by_role("dialog").get_by_role("button", name="Skip").click()
    page.wait_for_url("**/projects")
    say("dokploy", "admin made, tour skipped")


def pick_template(page):
    page.get_by_role("button", name="Create Project").click()
    page.get_by_role("dialog").get_by_label("Name").fill("Analytics")
    page.get_by_role("dialog").get_by_role("button", name="Create", exact=True).click()
    page.wait_for_url("**/project/**")
    page.get_by_role("button", name="Start from a template").click()
    page.get_by_role("button", name="Template source").click()
    page.locator("#template-base-url").fill(SOURCE)
    page.get_by_role("button", name="Apply", exact=True).click()
    page.keyboard.press("Escape")
    page.get_by_placeholder("Search templates").fill("mijascope")
    card = page.get_by_role("button", name=re.compile("MijaScope"))
    card.first.wait_for()
    page.wait_for_timeout(500)
    page.screenshot(path=shots / "1-template.png")
    card.first.click()
    page.get_by_role("button", name="Create", exact=True).wait_for()
    page.wait_for_timeout(500)
    page.screenshot(path=shots / "2-details.png")
    page.get_by_role("button", name="Create", exact=True).click()
    node = page.get_by_role("button", name=re.compile("mijascope.*sslip", re.S))
    node.wait_for()
    domain = re.search(r"[\w-]+\.sslip\.io", node.inner_text())[0]
    say("template", f"service made with the address {domain}")
    node.click()
    return domain


def deploy(page, before=None):
    """Presses the button and waits for a container other than `before`."""
    # The settings list further down has a "Deploy" of its own.
    page.get_by_role("button", name="Deploy", exact=True).first.click()
    page.get_by_role("button", name="Confirm").click()
    pressed = time.monotonic()
    while (now := container()) is None or now == before:
        if time.monotonic() - pressed > 120:
            raise RuntimeError("no new container after two minutes")
        time.sleep(0.5)
    page.get_by_label("Service details").get_by_text("Running", exact=True).first.wait_for(timeout=60_000)
    say("deploy", f"running {time.monotonic() - pressed:.1f} s after the button")
    return now


def add_setting(page, line):
    """What a person does to give the app the address of a PostgreSQL database."""
    page.get_by_role("tab", name="Environment").click()
    page.get_by_role("button", name="Show values").click()
    page.wait_for_timeout(500)
    page.screenshot(path=shots / "4-environment.png")
    page.locator(".cm-content").click()
    page.keyboard.press("Control+End")
    page.keyboard.type("\n" + line)
    page.get_by_role("button", name="Save", exact=True).click()
    page.get_by_text("Environments Added").wait_for()


def settings(name):
    lines = json.loads(docker("inspect", "-f", "{{json .Config.Env}}", container()[0]))
    return dict(line.split("=", 1) for line in lines).get(name)


def signed_in(page):
    return page.evaluate("fetch('/api/v1/auth/me').then(answer => answer.status)") == 200


def visit(page, domain):
    """A container that starts again has a new address. Until the proxy learns
    it, a request answers with an error or not at all, and a person reloads."""
    asked = time.monotonic()
    while time.monotonic() - asked < 60:
        try:
            if page.goto(f"http://{domain}/", timeout=5_000).ok:
                page.wait_for_load_state("networkidle")
                return say("app", f"answers {time.monotonic() - asked:.1f} s after the first try")
        except Timeout:
            continue
        time.sleep(0.5)
    raise RuntimeError(f"nothing answers at http://{domain}/")


def first_visit(page, domain):
    """The first person to open the app makes the admin account and stays signed in."""
    visit(page, domain)
    page.locator("input[name=name]").fill("Sample Owner")
    page.locator("input[name=email]").fill(ACCOUNT["email"])
    page.locator("input[name=password]").fill(ACCOUNT["password"])
    page.screenshot(path=shots / "5-setup.png")
    page.locator("button[type=submit]").click()
    page.wait_for_url(f"http://{domain}/")
    page.reload(wait_until="networkidle")
    page.screenshot(path=shots / "6-app.png")
    if not signed_in(page):
        raise RuntimeError("signed out after a reload")
    say("app", f"account made at http://{domain}/ and still signed in after a reload")


def main(browser):
    dokploy = browser.new_page(viewport={"width": 1440, "height": 900}, color_scheme="dark")
    dokploy.set_default_timeout(30_000)
    app = browser.new_page(viewport={"width": 1440, "height": 900}, locale="en-US")
    app.set_default_timeout(20_000)
    try:
        register(dokploy)
        domain = pick_template(dokploy)
        first = deploy(dokploy)
        dokploy.wait_for_timeout(1500)
        dokploy.screenshot(path=shots / "3-running.png")
        say("container", f"PUBLIC_URL={settings('PUBLIC_URL')}")
        first_visit(app, domain)
        add_setting(dokploy, "SHOP_DB_URL=postgres://reader:sample@shop:5432/shop")
        deploy(dokploy, before=first)
        say("container", f"SHOP_DB_URL={settings('SHOP_DB_URL')}")
        visit(app, domain)
        if not signed_in(app):
            raise RuntimeError("signed out after a second deployment")
        say("app", "a new container, the same account and still signed in")
        docker("restart", container()[0])
        visit(app, domain)
        if not signed_in(app):
            raise RuntimeError("signed out after a restart")
        say("app", "still signed in after a restart")
        app.screenshot(path=shots / "7-after-restart.png")
    except Exception as error:
        say("FAILED", str(error)[:1500])
        for name, page in (("dokploy", dokploy), ("app", app)):
            page.screenshot(path=shots / f"failed-{name}.png")
            (shots / f"failed-{name}.txt").write_text(page.url + "\n" + page.locator("body").aria_snapshot())
        return 1
    return 0


compose = pathlib.Path(__file__).parent / "blueprints/mijascope/docker-compose.yml"
IMAGE = re.search(r"image: (\S+)", compose.read_text())[1]
with sync_playwright() as playwright:
    # The runner has no public address, so the browser is told that the names
    # Dokploy hands out are this machine. The request still goes through Traefik.
    sys.exit(main(playwright.chromium.launch(channel="chrome", args=["--host-resolver-rules=MAP *.sslip.io 127.0.0.1"])))
