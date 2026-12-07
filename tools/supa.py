"""Tiny Supabase REST helper for the admin scripts (standard library only).

Needs two environment variables (never put the service key in the website):
    SUPABASE_URL           https://xxxx.supabase.co
    SUPABASE_SERVICE_KEY   the *service_role* key (Project Settings -> API)
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


def _env():
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        sys.exit("Set SUPABASE_URL and SUPABASE_SERVICE_KEY first (see README).")
    return url, key


def request(method, path, body=None, headers=None, raw=None):
    url, key = _env()
    h = {"apikey": key, "Authorization": "Bearer " + key}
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
