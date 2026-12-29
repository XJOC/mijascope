"""Installs the MijaScope template on a real Easypanel, the way a person does it.

Usage: easypanel.py <file with the JSON the template makes>
"""

import pathlib
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

PANEL = "http://localhost:3000"
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)
started = time.monotonic()


def say(step, words):
    print(f"{time.monotonic() - started:6.1f} s | {step} | {words}", flush=True)


def look(page, name):
    page.wait_for_timeout(1500)
    page.screenshot(path=shots / f"{name}.png")
    text = page.url + "\n" + page.locator("body").aria_snapshot()
    (shots / f"{name}.txt").write_text(text)
    say(name, text[:3000])


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.goto(PANEL)
    page.wait_for_load_state("networkidle")
    look(page, "0-first-page")
