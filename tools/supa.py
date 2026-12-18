"""Tiny Supabase REST helper for the admin scripts (standard library only).

Interactive commands can read the project URL from config.js and prompt
for a secret key. Automation should supply SUPABASE_URL and
SUPABASE_SERVICE_KEY together. Never store a secret in the website.
"""
from functools import lru_cache
import getpass
from pathlib import Path
import re
import warnings
import json
import os
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request


def _site_url():
    config = Path(__file__).resolve().parent.parent / "config.js"
    if not config.is_file():
        return ""
    match = re.search(
        r"""^\s*SUPABASE_URL\s*:\s*["'](https://[a-z0-9-]+\.supabase\.co)/?["']""",
        config.read_text(encoding="utf-8-sig"), re.MULTILINE,
    )
    return match.group(1) if match else ""


def _example_url(url):
    return bool(re.fullmatch(
        r"https?://(?:x+|abcdefgh|your-project(?:-ref)?|example)\.supabase\.co", url, re.I
    ))


@lru_cache(maxsize=1)
def _env():
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
    interactive = sys.stdin is not None and sys.stdin.isatty()
    if _example_url(url):
        print("Ignoring the example SUPABASE_URL. Checking the project in config.js.", file=sys.stderr)
        url = ""
    if not url and interactive:
        url = _site_url()
        if _example_url(url):
            sys.exit("Replace the example SUPABASE_URL in config.js with your Supabase Project URL.")
        # Never silently send an existing environment secret to a file-selected host.
        if url and key and input(f"Use SUPABASE_SERVICE_KEY with {url}? [y/N] ").strip().lower() not in ("yes", "y"):
            sys.exit("Cancelled before connecting.")
    if not url:
        sys.exit("Set SUPABASE_URL to your project URL or configure config.js in an interactive terminal.")
    if not key and interactive:
        print(f"Supabase project: {url}")
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            try:
                key = getpass.getpass("Supabase secret key (hidden): ").strip()
            except (EOFError, getpass.GetPassWarning):
                sys.exit("Cannot hide input here. Use a terminal or set SUPABASE_SERVICE_KEY.")
    if not key:
        sys.exit("Missing SUPABASE_SERVICE_KEY. Run in a terminal or set the environment variable.")
    if key.startswith("sb_publishable_"):
        sys.exit("Use the server-side secret key, not the website publishable key.")
    return url, key


def request(method, path, body=None, headers=None, raw=None):
    url, key = _env()
    h = {"apikey": key}
    if not key.startswith("sb_secret_"):
        h["Authorization"] = "Bearer " + key  # legacy service_role JWT
    if body is not None:
        h["Content-Type"] = "application/json"
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
    h.update(headers or {})
    req = urllib.request.Request(url + path, data=raw, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            txt = r.read().decode("utf-8")
            return json.loads(txt) if txt.strip() else None
    except urllib.error.HTTPError as e:
        sys.exit(f"Supabase {method} {path} failed: {e.code} {e.read().decode('utf-8', 'replace')}")
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, socket.gaierror):
            sys.exit("DNS lookup failed. Check SUPABASE_URL, config.js and your network connection.")
        raise


def select_all(table, columns="*", query=""):
    """GET every row (pages of 1000)."""
    out, start = [], 0
    while True:
        rows = request("GET", f"/rest/v1/{table}?select={columns}{query}",
                       headers={"Range-Unit": "items", "Range": f"{start}-{start + 999}"})
        out.extend(rows or [])
        if not rows or len(rows) < 1000:
            return out
        start += 1000


def upsert(table, rows, conflict):
    for i in range(0, len(rows), 200):
        request("POST", f"/rest/v1/{table}?on_conflict={conflict}", rows[i:i + 200],
                headers={"Prefer": "resolution=merge-duplicates,return=minimal"})


def rpc(name, args):
    return request("POST", f"/rest/v1/rpc/{name}", args)


def upload_file(bucket, name, path, content_type="image/png"):
    with open(path, "rb") as f:
        data = f.read()
    request("POST", f"/storage/v1/object/{bucket}/{urllib.parse.quote(name)}", raw=data,
            headers={"Content-Type": content_type, "x-upsert": "true"})
