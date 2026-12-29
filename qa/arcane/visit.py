"""Opens the app the platform started, the way a person at home does.

Usage: visit.py [--signed-up] <address>...   The first address makes the admin
account, every other one signs in with it. With --signed-up all sign in.
"""

import pathlib
import sys
import time

from playwright.sync_api import sync_playwright

ACCOUNT = {"email": "owner@example.com", "password": "a-long-sample-password"}
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)

addresses = [word for word in sys.argv[1:] if word != "--signed-up"]
signed_up = len(addresses) < len(sys.argv) - 1

with sync_playwright() as playwright:
    chrome = playwright.chromium.launch(channel="chrome")
    for number, address in enumerate(addresses):
        new = number == 0 and not signed_up
        page = chrome.new_page(viewport={"width": 1440, "height": 900}, locale="en-US")
        page.goto(address)
        if new:
            page.locator("input[name=name]").fill("Sample Owner")
        page.locator("input[name=email]").fill(ACCOUNT["email"])
        page.locator("input[name=password]").fill(ACCOUNT["password"])
        page.locator("button[type=submit]").click()
        page.wait_for_url(address + "/")
        page.reload(wait_until="networkidle")
        status = page.evaluate("fetch('/api/v1/auth/me').then(answer => answer.status)")
        page.screenshot(path=shots / f"{int(time.time())}.png")
        done = "account made" if new else "signed in"
        print(f"{address} | {done} | after a reload: {status}", flush=True)
        if status != 200:
            sys.exit(1)
