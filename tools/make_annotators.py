#!/usr/bin/env python3
"""Create annotators (each gets a private link) and an admin token.

    python3 tools/make_annotators.py --site https://<your-site> A1:Rina A2:Sumi A3:Tanvir
    python3 tools/make_annotators.py --site https://<your-site> --admin     # new admin token
    python3 tools/make_annotators.py --site https://<your-site> --list      # show links again

Send each person ONLY their own link. Anyone with a link can annotate as that
person, so do not post links in a group chat.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import supa  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("people", nargs="*", help="ID:Name, e.g. A1:Rina")
    ap.add_argument("--site", default="", help="public URL of the website")
    ap.add_argument("--admin", action="store_true", help="create an admin token")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()

    if a.people:
        rows = []
        for p in a.people:
            pid, _, name = p.partition(":")
            rows.append({"annotator_id": pid.strip(), "name": (name or pid).strip()})
        supa.upsert("annotators", rows, "annotator_id")
    if a.admin:
        r = supa.request("POST", "/rest/v1/admins", [{"note": "created by make_annotators.py"}],
                         headers={"Prefer": "return=representation"})
        print(f"ADMIN token (open {a.site.rstrip('/')}/admin.html and paste it): {r[0]['token']}")

    if a.people or a.list:
        base = a.site.rstrip("/") + "/index.html?k=" if a.site else "code: "
        for r in sorted(supa.select_all("annotators", "annotator_id,name,token,active"), key=lambda x: x["annotator_id"]):
            print(f"{r['annotator_id']:<6} {r['name']:<20} {'' if r['active'] else '(inactive) '}{base}{r['token']}")


if __name__ == "__main__":
    main()
