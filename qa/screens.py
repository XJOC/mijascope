"""Pictures of pages as one person: screens.py <address> <output folder> <email> <password> <path>..."""
import pathlib
import re
import sys

from playwright.sync_api import sync_playwright

base, out, email, password, paths = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5:]
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=["--no-sandbox"])
    for language, locale, theme in (("en", "en-US", "light"), ("ar", "ar-SA", "dark")):
        context = browser.new_context(viewport={"width": 1280, "height": 860}, locale=locale, color_scheme=theme)
        page = context.new_page()
        page.on("pageerror", lambda error: print("  PAGE ERROR", error))
        page.goto(base + "/login")
        page.fill("input[name=email]", email)
        page.fill("input[name=password]", password)
        page.locator("button[type=submit]").first.click()
        page.wait_for_url(re.compile(r"/$"), timeout=15000)
        for path in paths:
            page.goto(base + path)
            page.wait_for_timeout(2500)
            name = f"{language}{path.replace('/', '-')}"
            page.screenshot(path=out / f"{name}.png")
            if language == "en":
                print(f"  [{name}] {page.locator('main').first.inner_text().strip()[:700]!r}")
        context.close()
    browser.close()
