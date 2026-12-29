"""What a real browser does with a session cookie on a page without HTTPS.

Usage: cookies.py <browser>   (safari, chrome or firefox; its driver must listen on 127.0.0.1:4444)
"""

import http.server
import json
import sys
import threading
import urllib.request

BROWSER = sys.argv[1]
DRIVER = "http://127.0.0.1:4444"
COOKIE = "HttpOnly; SameSite=Lax; Path=/"
# Path of a page -> the cookie it sets. `/show` says what the browser sent back.
SETS = {
    "/secure": f"s=old; Secure; {COOKIE}; Max-Age=600",
    "/plain": f"s=new; {COOKIE}; Max-Age=600",
    "/drop-plain": f"s=; {COOKIE}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "/drop-secure": f"s=; Secure; {COOKIE}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
}


class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        if self.path in SETS:
            self.send_header("Set-Cookie", SETS[self.path])
        self.send_header("Content-Type", "text/html")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(f"<title>{self.headers.get('Cookie', 'none')}</title>".encode())

    def log_message(self, *_):
        pass


def driver(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(DRIVER + path, data, {"Content-Type": "application/json"}, method=method)
    with urllib.request.urlopen(request, timeout=90) as answer:
        return json.load(answer)["value"]


OPTIONS = {
    "safari": {"browserName": "safari"},
    "chrome": {"browserName": "chrome", "goog:chromeOptions": {"args": ["--headless=new", "--no-sandbox"]}},
    "firefox": {"browserName": "firefox", "moz:firefoxOptions": {"args": ["-headless"]}},
}

server = http.server.ThreadingHTTPServer(("0.0.0.0", 8099), Page)
threading.Thread(target=server.serve_forever, daemon=True).start()

STEPS = [
    ("a Secure cookie", ["/secure"], "s=old"),
    ("a cookie without Secure", ["/plain"], "s=new"),
    ("Secure, then replaced without Secure", ["/secure", "/plain"], "s=new"),
    ("Secure, then deleted without Secure", ["/secure", "/drop-plain"], "none"),
    ("without Secure, then deleted without Secure", ["/plain", "/drop-plain"], "none"),
]

for host in sys.argv[2:]:
    for name, pages, wanted in STEPS:
        started = driver("POST", "/session", {"capabilities": {"alwaysMatch": OPTIONS[BROWSER]}})
        session = f"/session/{started['sessionId']}"
        version = started["capabilities"].get("browserVersion", "?")
        try:
            for page in [*pages, "/show"]:
                driver("POST", session + "/url", {"url": f"http://{host}:8099{page}"})
            sent = driver("GET", session + "/title")
        finally:
            driver("DELETE", session)
        mark = "ok " if sent == wanted else "DIFFERS"
        print(f"{BROWSER} {version} | {host} | {name} | browser sends: {sent} | {mark}", flush=True)
