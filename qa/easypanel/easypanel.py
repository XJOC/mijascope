"""Checks the Easypanel template without an Easypanel.

playground: the page of the template repository shows our template and its JSON.
app <address>: the same container behind Traefik over HTTPS, as Easypanel runs it.
"""

import pathlib
import re
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

ACCOUNT = {"email": "owner@example.com", "password": "a-long-sample-password"}
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)
started = time.monotonic()


def say(step, words):
    print(f"{time.monotonic() - started:6.1f} s | {step} | {words}", flush=True)


def signed_in(page):
    return page.evaluate("fetch('/api/v1/auth/me').then(answer => answer.status)") == 200


def visit(page, address):
    """A new container takes a moment before the proxy finds it."""
    for _ in range(60):
        if page.goto(address).ok:
            return page.wait_for_load_state("networkidle")
        time.sleep(0.5)
    raise RuntimeError(f"nothing answers at {address}")


def app(browser, address):
    page = browser.new_page(viewport={"width": 1440, "height": 900}, locale="en-US", ignore_https_errors=True)
    visit(page, address)
    page.locator("input[name=name]").fill("Sample Owner")
    page.locator("input[name=email]").fill(ACCOUNT["email"])
    page.locator("input[name=password]").fill(ACCOUNT["password"])
    page.locator("button[type=submit]").click()
    page.wait_for_url(address + "/")
    page.reload(wait_until="networkidle")
    page.screenshot(path=shots / "app.png")
    assert signed_in(page), "signed out after a reload"
    cookie = next(one for one in page.context.cookies() if one["httpOnly"])
    say("app", f"account made, still signed in after a reload, cookie secure: {cookie['secure']}")
    for words, command in (("a restart", "restart"), ("a new container", "recreate")):
        subprocess.run(["bash", "qa/easypanel/app.sh", command], check=True, stdout=subprocess.DEVNULL)
        visit(page, address)
        assert signed_in(page), f"signed out after {words}"
        say("app", f"still signed in after {words}")


def playground(browser, address):
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    page.goto(address)
    page.wait_for_load_state("networkidle")
    page.screenshot(path=shots / "playground-list.png")
    say("playground", page.locator("body").aria_snapshot()[:1200])
    for name in ("#mijascope", "/mijascope", "?template=mijascope"):
        page.goto(address + "/" + name.lstrip("/"))
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(500)
        text = re.sub(r"\s+", " ", page.locator("body").inner_text())
        say(name, text[:500])
        page.screenshot(path=shots / f"playground{re.sub('[^a-z]', '-', name)}.png")


with sync_playwright() as playwright:
    chrome = playwright.chromium.launch(channel="chrome", args=["--host-resolver-rules=MAP *.easypanel.test 127.0.0.1"])
    {"app": app, "playground": playground}[sys.argv[1]](chrome, sys.argv[2])
