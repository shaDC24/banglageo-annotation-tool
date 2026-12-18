#!/usr/bin/env python3
"""Register annotator IDs. Only the admin uses a private token.

    python tools/make_annotators.py A1 A2
    python tools/make_annotators.py A3:Rina --admin
    python tools/make_annotators.py --list
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import supa  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("people", nargs="*", help="ID or ID:Name, e.g. A1 or A1:Rina")
    ap.add_argument("--site", default="", help="public URL of the website")
    ap.add_argument("--admin", action="store_true", help="create an admin token")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()

    if a.people:
        rows = []
        for p in a.people:
            pid, _, name = p.partition(":")
            pid = pid.strip()
            if not pid or any(r["annotator_id"] == pid for r in rows):
                ap.error("Each annotator needs a nonempty, unique ID.")
            rows.append({"annotator_id": pid, "name": name.strip() or pid})
        supa.upsert("annotators", rows, "annotator_id")
    if a.admin:
        r = supa.request("POST", "/rest/v1/admins", [{"note": "created by make_annotators.py"}],
                         headers={"Prefer": "return=representation"})
        print(f"ADMIN token (open {a.site.rstrip('/')}/admin.html and paste it): {r[0]['token']}")

    if a.people or a.list:
        if a.site:
            print("Shared login page: " + a.site.rstrip("/") + "/index.html")
        print("Annotator ID    Name")
        for row in sorted(supa.select_all("annotators", "annotator_id,name,active"), key=lambda x: x["annotator_id"]):
            status = "" if row["active"] else " (inactive)"
            print(f"{row['annotator_id']:<16}{row.get('name') or ''}{status}")


if __name__ == "__main__":
    main()
