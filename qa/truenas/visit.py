"""Opens the app TrueNAS started, the way a person at home does.

Usage: visit.py <address>...   The first address makes the admin account,
every other one signs in with it.
"""

import pathlib
import sys
import time

from playwright.sync_api import sync_playwright

ACCOUNT = {"email": "owner@example.com", "password": "a-long-sample-password"}
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)

with sync_playwright() as playwright:
    chrome = playwright.chromium.launch(channel="chrome")
    for number, address in enumerate(sys.argv[1:]):
        page = chrome.new_page(viewport={"width": 1440, "height": 900}, locale="en-US")
        page.goto(address)
        if number == 0:
            page.locator("input[name=name]").fill("Sample Owner")
        page.locator("input[name=email]").fill(ACCOUNT["email"])
        page.locator("input[name=password]").fill(ACCOUNT["password"])
        page.locator("button[type=submit]").click()
        page.wait_for_url(address + "/")
        page.reload(wait_until="networkidle")
        status = page.evaluate("fetch('/api/v1/auth/me').then(answer => answer.status)")
        page.screenshot(path=shots / f"{int(time.time())}.png")
        done = "account made" if number == 0 else "signed in"
        print(f"{address} | {done} | after a reload: {status}", flush=True)
        if status != 200:
            sys.exit(1)
