"""An admin opens the editor of saved questions and presses "Save question": save.py <address> <output folder> <email> <password> <id>..."""
import pathlib
import re
import sys

from playwright.sync_api import sync_playwright

base, out, email, password, ids = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5:]
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", args=["--no-sandbox"])
    page = browser.new_context(viewport={"width": 1280, "height": 860}, locale="en-US").new_page()
    sent = []
    page.on("response", lambda r: r.request.method == "PUT" and sent.append(f"{r.status} {r.url.split('/api/v1')[-1]}"))
    page.goto(base + "/login")
    page.fill("input[name=email]", email)
    page.fill("input[name=password]", password)
    page.locator("button[type=submit]").first.click()
    page.wait_for_url(re.compile(r"/$"), timeout=15000)
    for id in ids:
        sent.clear()
        page.goto(f"{base}/questions/{id}/edit")
        page.wait_for_timeout(2500)
        save = page.get_by_role("button", name="Save question", exact=True).first
        print(f"  question {id}: the button can be pressed: {save.is_enabled()}")
        if save.is_enabled():
            save.click()
            page.wait_for_timeout(2500)
        page.screenshot(path=out / f"saved-{id}.png")
        print(f"  question {id}: sent {sent or 'nothing'}, now on {page.url.replace(base, '')}")
    browser.close()
