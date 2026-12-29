"""First sign-in the way a new visitor does it, in a real browser.

Usage: first_login.py <browser> <new binary> <network address> [<v2.20.0 binary>]
The browser's own WebDriver must listen on 127.0.0.1:4444, and `bi.test` must
resolve to this machine. With nginx on :443 for https://bi.test, set HTTPS=1.
"""

import base64
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

BROWSER, BINARY, ADDRESS = sys.argv[1:4]
OLD = sys.argv[4] if len(sys.argv) > 4 else None
DRIVER = "http://127.0.0.1:4444"
ELEMENT = "element-6066-11e4-a52e-4f735466cecf"
OPTIONS = {
    "safari": {"browserName": "safari"},
    "chrome": {
        "browserName": "chrome",
        "acceptInsecureCerts": True,
        "goog:chromeOptions": {"args": ["--headless=new", "--no-sandbox", "--window-size=1100,900", "--lang=en-US"]},
    },
    "firefox": {"browserName": "firefox", "acceptInsecureCerts": True, "moz:firefoxOptions": {"args": ["-headless"]}},
}
shots = pathlib.Path("shots")
shots.mkdir(exist_ok=True)
failed = 0


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(DRIVER + path, data, {"Content-Type": "application/json"}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=60) as answer:
            return json.load(answer)["value"]
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{path}: {json.load(error)['value'].get('message', '')[:200]}") from None


class Browser:
    def __enter__(self):
        started = call("POST", "/session", {"capabilities": {"alwaysMatch": OPTIONS[BROWSER]}})
        self.path = f"/session/{started['sessionId']}"
        self.version = started["capabilities"].get("browserVersion", "?")
        return self

    def __exit__(self, *_):
        call("DELETE", self.path)

    def open(self, url):
        call("POST", self.path + "/url", {"url": url})

    def reload(self):
        call("POST", self.path + "/refresh", {})

    def js(self, script):
        return call("POST", self.path + "/execute/async", {"script": script, "args": []})

    def ask(self, method, path):
        """The status of a request the page itself sends."""
        return self.js(
            f"const done = arguments[0]; fetch('/api/v1/{path}', {{ method: '{method}' }}).then(r => done(r.status), e => done(String(e)))"
        )

    def value(self, expression):
        return self.js(f"arguments[0]({expression})")

    def wait(self, expression, what):
        for _ in range(100):
            found = self.value(expression)
            if found:
                return found
            time.sleep(0.1)
        raise RuntimeError(f"never saw {what}; page says: {self.value('document.body.innerText')[:200]!r}")

    def element(self, css):
        self.wait(f"document.querySelector({json.dumps(css)}) !== null", css)
        found = call("POST", self.path + "/element", {"using": "css selector", "value": css})
        return f"{self.path}/element/{found[ELEMENT]}"

    def fill(self, **fields):
        for name, text in fields.items():
            call("POST", self.element(f"input[name={name}]") + "/value", {"text": text})
        call("POST", self.element("button[type=submit]") + "/click", {})

    def shot(self, name):
        picture = call("GET", self.path + "/screenshot")
        (shots / f"{BROWSER}-{name}.png").write_bytes(base64.b64decode(picture))


class Server:
    def __init__(self, folder, port=8080, binary=BINARY, **settings):
        clean = {key: os.environ[key] for key in ("PATH", "HOME") if key in os.environ}
        self.env = {**clean, "BIND_ADDR": f"0.0.0.0:{port}", "DATABASE_PATH": f"{folder}/app.db", **settings}
        self.binary, self.port = binary, port

    def __enter__(self):
        self.process = subprocess.Popen([self.binary], env=self.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(200):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/v1/health", timeout=1).close()
                return self
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("the server did not start")

    def __exit__(self, *_):
        self.process.terminate()
        self.process.wait(20)


ACCOUNT = {"email": "owner@example.com", "password": "a-long-sample-password"}


def sign_up(browser, url):
    browser.open(url)
    browser.fill(name="Sample Owner", **ACCOUNT)
    # The page says the account is made, then opens the home page by itself.
    browser.wait("location.pathname === '/'", "the home page")


def expect(browser, what, got, wanted):
    if got != wanted:
        raise RuntimeError(f"{what}: got {got}, wanted {wanted}")


def comes_and_goes(browser, url):
    """Reload, sign out, sign in, reload."""
    browser.reload()
    expect(browser, "signed in after a reload", browser.ask("GET", "auth/me"), 200)
    expect(browser, "sign out", browser.ask("POST", "auth/logout"), 204)
    expect(browser, "signed out", browser.ask("GET", "auth/me"), 401)
    browser.open(url + "/login")
    browser.fill(**ACCOUNT)
    browser.wait("location.pathname === '/'", "the home page")
    browser.reload()
    expect(browser, "signed in again after a reload", browser.ask("GET", "auth/me"), 200)


def run(name, steps):
    global failed
    with tempfile.TemporaryDirectory() as folder, Browser() as browser:
        try:
            said = steps(folder, browser) or "account made, reload, sign out, sign in, reload"
            mark = "pass"
        except (RuntimeError, OSError) as error:
            failed += 1
            said, mark = str(error).replace("\n", " "), "FAIL"
            browser.shot("failed-" + name.replace(" ", "-").replace(",", ""))
        print(f"{mark} | {BROWSER} {browser.version} | {name} | {said}".replace(ADDRESS, "SERVER"), flush=True)


def full(url, port=8080, **settings):
    def steps(folder, browser):
        with Server(folder, port, **settings):
            sign_up(browser, url)
            comes_and_goes(browser, url)

    return steps


def unset_name(folder, browser):
    with Server(folder):
        browser.open("http://bi.test:8080")
        text = browser.wait("document.querySelector('[role=alert]')?.innerText", "the alert")
        expect(browser, "forms on the page", browser.value("document.querySelectorAll('form').length"), 0)
        expect(browser, "the exact line", "PUBLIC_URL=http://bi.test:8080" in text, True)
        browser.shot("unset")
        return "no form, and the exact line to set"


def wrong_address(folder, browser):
    with Server(folder, PUBLIC_URL="https://bi.test"):
        browser.open(f"http://{ADDRESS}:8080")
        browser.fill(name="Sample Owner", **ACCOUNT)
        text = browser.wait("document.querySelector('[role=alert]')?.innerText", "the alert")
        expect(browser, "a line to paste", ADDRESS in text, False)
        expect(browser, "the usual address is named", "usual address" in text, True)
        browser.shot("other")
        return "refused, sent to the usual address"


def upgrade(folder, browser):
    url = "http://localhost:8080"
    with Server(folder, binary=OLD):
        sign_up(browser, url)
        expect(browser, "signed in on v2.20.0", browser.ask("GET", "auth/me"), 200)
    with Server(folder):
        comes_and_goes(browser, url)
    return "still signed in after the upgrade, sign out, sign in, reload"


run("localhost, nothing set", full("http://localhost:8080"))
run("127.0.0.1, nothing set", full("http://127.0.0.1:8080"))
run("another port, nothing set", full("http://localhost:9090", 9090))
run("network address, nothing set", full(f"http://{ADDRESS}:8080"))
run("name, nothing set", unset_name)
run("name, PUBLIC_URL set to it", full("http://bi.test:8080", PUBLIC_URL="http://bi.test:8080"))
run("PUBLIC_URL is https, opened by address", wrong_address)
if os.environ.get("HTTPS"):
    run("https behind nginx", full("https://bi.test", PUBLIC_URL="https://bi.test"))
if OLD:
    run("upgrade from v2.20.0", upgrade)
sys.exit(1 if failed else 0)
