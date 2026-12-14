"""One-time sign-in for the Antigravity image provider.

Run:
    python <profile>/plugins/image_gen/antigravity/login.py

It opens a browser to Google's OAuth consent screen, catches the callback on
localhost:51121, exchanges the code for tokens, discovers the Code Assist
project, and writes ANTIGRAVITY_* values into the profile .env.

Tokens never appear on screen, in chat, in config.yaml, or in memory. The
browser window is yours: you sign in with the Google account that owns the
Antigravity / Google AI Pro subscription.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import sys
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

HERE = Path(__file__).resolve().parent
CLIENT_CFG = json.loads((HERE / "oauth_clients.json").read_text(encoding="utf-8"))
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REDIRECT = CLIENT_CFG["redirect_uri"]
SCOPES = " ".join(CLIENT_CFG["scopes"])
CALLBACK_PATH = urlparse(REDIRECT).path


def env_path() -> Path:
    home = os.environ.get("HERMES_HOME", "")
    candidate = Path(home) / ".env" if home else None
    if candidate and candidate.parent.is_dir():
        return candidate
    # <profile>/plugins/image_gen/antigravity -> <profile>/.env
    return HERE.parent.parent.parent / ".env"


def save_env(values: dict[str, str]) -> None:
    path = env_path()
    lines = path.read_text(encoding="utf-8").splitlines() if path.is_file() else []
    out, seen = [], set()
    for line in lines:
        key = line.split("=", 1)[0].strip() if "=" in line else None
        if key in values:
            out.append(f"{key}={values[key]}")
            seen.add(key)
        else:
            out.append(line)
    for key, value in values.items():
        if key not in seen:
            out.append(f"{key}={value}")
    path.write_text("\n".join(out) + "\n", encoding="utf-8")
    print(f"[ok] credentials saved to {path}")


class Callback(BaseHTTPRequestHandler):
    code: str | None = None
    state: str | None = None
    error: str | None = None

    def do_GET(self):  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path != CALLBACK_PATH:
            self.send_error(404)
            return
        query = parse_qs(parsed.query)
        Callback.state = query.get("state", [""])[0]
        Callback.code = query.get("code", [""])[0] or None
        Callback.error = query.get("error", [""])[0] or None
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        msg = "登录成功，可以关掉这个页面回到 Hermes。" if Callback.code else "登录未完成：" + (Callback.error or "没有拿到 code")
        self.wfile.write(f"<html><body style='font-family:sans-serif;padding:40px'><h2>{msg}</h2></body></html>".encode("utf-8"))

    def log_message(self, *args):
        pass


def pkce():
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = base64.urlsafe_b64encode(secrets.token_bytes(16)).rstrip(b"=").decode()
    return verifier, challenge, state


def exchange(code: str, verifier: str, httpx):
    """Exchange the code with the authoritative client pair and CLI headers."""
    cid = CLIENT_CFG["client_ids"][0]
    secret = CLIENT_CFG["client_secrets"][0]
    headers = CLIENT_CFG.get("token_exchange_headers", {})
    try:
        with httpx.Client(timeout=25.0, headers=headers) as client:
            resp = client.post(TOKEN_URL, data={
                "client_id": cid,
                "client_secret": secret,
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": REDIRECT,
                "code_verifier": verifier,
            })
        if resp.status_code == 200:
            return resp.json()
        print(f"[warn] token endpoint HTTP {resp.status_code}: {resp.text[:200]}")
    except Exception as exc:
        print(f"[warn] token exchange error: {str(exc)[:200]}")
    return None


def email_from(token: str) -> str:
    try:
        payload = token.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        return json.loads(base64.urlsafe_b64decode(payload)).get("email", "")
    except Exception:
        return ""


def discover_project(token: str, httpx) -> str:
    headers = {
        "User-Agent": "google-api-nodejs-client/9.15.1",
        "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
        "Client-Metadata": json.dumps({"ideType": "ANTIGRAVITY", "platform": "WINDOWS_AMD64", "pluginType": "GEMINI"}),
        "Content-Type": "application/json",
        "Authorization": f"Bearer {token}",
    }
    for base in ("https://cloudcode-pa.googleapis.com", "https://daily-cloudcode-pa.sandbox.googleapis.com",
                 "https://autopush-cloudcode-pa.sandbox.googleapis.com", "https://daily-cloudcode-pa.googleapis.com"):
        try:
            with httpx.Client(timeout=25.0) as client:
                resp = client.post(f"{base}/v1internal:loadCodeAssist", headers=headers,
                                   json={"metadata": {"ideType": "ANTIGRAVITY", "platform": "WINDOWS_AMD64", "pluginType": "GEMINI"}})
            if not resp.is_success:
                print(f"  loadCodeAssist {base.split('//')[1].split('/')[0]}: HTTP {resp.status_code}")
                continue
            project = resp.json().get("cloudaicompanionProject")
            if isinstance(project, str) and project.strip():
                return project.strip()
            if isinstance(project, dict) and str(project.get("id", "")).strip():
                return str(project["id"]).strip()
        except Exception as exc:
            print(f"  loadCodeAssist error: {str(exc)[:120]}")
    print("[warn] no account project returned; will use the compatibility fallback project")
    return ""


def main() -> int:
    try:
        import httpx
    except ImportError:
        print("httpx is required. Install with: pip install httpx")
        return 1

    verifier, challenge, state = pkce()
    params = {
        "response_type": "code",
        "client_id": CLIENT_CFG["client_ids"][0],
        "redirect_uri": REDIRECT,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": state,
        "scope": SCOPES,
        "access_type": "offline",
        "prompt": "consent",
    }
    url = f"{AUTH_URL}?{urlencode(params)}"

    server = HTTPServer(("127.0.0.1", int(urlparse(REDIRECT).port or 51121)), Callback)
    print("Opening Google sign-in in your browser...")
    print("Sign in with the account that has your Antigravity / Google AI Pro subscription.")
    webbrowser.open(url)
    print("Waiting for the callback (up to 180s)...")

    deadline = time.time() + 180
    while time.time() < deadline and Callback.code is None and Callback.error is None:
        server.handle_request()
    server.server_close()

    if Callback.error:
        print(f"[fail] Google returned an error: {Callback.error}")
        return 1
    if not Callback.code:
        print("[fail] no authorization code received")
        return 1
    if Callback.state != state:
        print("[fail] OAuth state mismatch - refusing the callback")
        return 1

    print("[ok] authorization code received, exchanging for tokens...")
    data = exchange(Callback.code, verifier, httpx)
    if not data or not data.get("access_token"):
        print("[fail] token exchange failed for all extracted client credentials")
        return 1

    token = data["access_token"]
    refresh = data.get("refresh_token", "")
    expires = str(int(time.time()) + int(data.get("expires_in", 3600)))
    ident = email_from(token)
    print(f"[ok] signed in as {ident or '(email unavailable)'}")

    project = discover_project(token, httpx)
    values = {
        "ANTIGRAVITY_ACCESS_TOKEN": token,
        "ANTIGRAVITY_REFRESH_TOKEN": refresh,
        "ANTIGRAVITY_TOKEN_EXPIRES": expires,
        "ANTIGRAVITY_ACCOUNT_EMAIL": ident,
    }
    if project:
        values["ANTIGRAVITY_PROJECT_ID"] = project
    save_env(values)
    print("[done] You can now pick provider 'antigravity' under Tools -> Image Generation.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
