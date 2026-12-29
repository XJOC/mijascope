"""Creates a project in a running Arcane from the template's own files, starts
it there, and later takes it down and starts it again.

Usage: arcane.py create <template folder> | arcane.py again
"""

import json
import os
import pathlib
import sys

from playwright.sync_api import sync_playwright

ARCANE = "http://localhost:3552"
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)


def checked(answer, step):
    if not answer.ok:
        sys.exit(f"{step}: {answer.status} {answer.text()[:600]}")
    print(f"{step}: {answer.status}", flush=True)
    return answer


with sync_playwright() as playwright:
    context = playwright.chromium.launch(channel="chrome").new_context(
        base_url=ARCANE, viewport={"width": 1440, "height": 900}, extra_http_headers={"Origin": ARCANE}
    )
    api = context.request
    checked(api.post("/api/auth/login", data={"username": "arcane", "password": os.environ["ARCANE_PASSWORD"]}), "sign in")
    if sys.argv[1] == "create":
        template = pathlib.Path(sys.argv[2])
        project = {
            "name": "mijascope",
            "composeContent": (template / "compose.yaml").read_text(),
            "envContent": (template / ".env.example").read_text(),
        }
        form = {"project": json.dumps(project), "manifest": json.dumps({"fileChanges": []})}
        checked(api.post("/api/agents/0/projects", multipart=form), "project created")
    listed = checked(api.get("/api/agents/0/projects"), "projects").json()
    found = next(project for project in listed["data"] if project["name"] == "mijascope")
    path = f"/api/agents/0/projects/{found['id']}"
    if sys.argv[1] == "again":
        checked(api.post(path, params={"action": "down"}, timeout=90_000), "down")
    log = checked(api.post(path + "/deploy", params={"action": "up"}, data={}, timeout=120_000), "up").text()
    print("\n".join(log.splitlines()[-4:]))
    page = context.new_page()
    # The page keeps a live connection open, so the network never goes quiet.
    page.goto(f"/projects/{found['id']}", wait_until="load")
    page.wait_for_timeout(4000)
    page.screenshot(path=shots / f"arcane-{sys.argv[1]}.png")
