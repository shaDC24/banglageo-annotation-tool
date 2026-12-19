#!/usr/bin/env python3
"""Back up / export every annotation (with the real model names).

    python3 tools/export.py                  # -> backups/<date_time>/
    python3 tools/export.py --out results    # choose the folder

Writes:
  annotations.csv        one row per (annotator, response), with evidence text
  annotations.json       the same, plus full highlight offsets
  history.json           every save ever made (nothing is lost)
  agreement.csv          Krippendorff's alpha (ordinal) per language x dimension
  per_model_means.csv    mean score per model x language x dimension
Run it as often as you like (e.g. every evening while annotation is going on).
"""
import argparse
import collections
import csv
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

DIMS = ["visual", "knowledge", "reasoning", "language"]


def kripp_alpha_ordinal(units, values=(0, 1, 2)):
    """units: list of lists of values (one list per response, >=2 coders)."""
    idx = {v: i for i, v in enumerate(values)}
    k = len(values)
    o = [[0.0] * k for _ in range(k)]
    for vs in units:
        m = len(vs)
        if m < 2:
            continue
        for i in range(m):
            for j in range(m):
                if i != j:
                    o[idx[vs[i]]][idx[vs[j]]] += 1.0 / (m - 1)
    nc = [sum(row) for row in o]
    n = sum(nc)
    if n < 2:
        return None

    def d2(c, kk):
        a, b = min(c, kk), max(c, kk)
        s = sum(nc[a:b + 1]) - (nc[a] + nc[b]) / 2.0
        return s * s

    do = sum(o[c][kk] * d2(c, kk) for c in range(k) for kk in range(k))
    de = sum(nc[c] * nc[kk] * d2(c, kk) for c in range(k) for kk in range(k))
    return None if de == 0 else 1 - (n - 1) * do / de


# Same stable keys and display order as config.js.
ERROR_TAGS = {
    "excessive_length": "Reasoning unnecessarily long",
    "repetition": "Repetitive reasoning / Looping",
    "missing_steps": "Missing intermediate steps",
    "irrelevant_reasoning": "Irrelevant reasoning",
    "incorrect_formula": "Incorrect formula / theorem",
    "calculation_error": "Arithmetic / Calculation error",
    "incorrect_application": "Incorrect application of formula",
    "algebra_error": "Algebraic manipulation error",
    "mixed_language": "Bangla-English mixed words",
    "incorrect_terminology": "Incorrect Bangla terminology",
    "mixed_scripts": "Mixed scripts / Garbled text"
}


def main():
    import supa
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join("backups", datetime.datetime.now().strftime("%Y-%m-%d_%H%M")))
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)

    probs = {p["uid"]: p for p in supa.select_all("problems")}
    resps = {r["response_id"]: r for r in supa.select_all("responses")}
    anns = supa.select_all("annotations")
    hist = supa.select_all("annotation_history")

    rows = []
    for n in anns:
        r = resps.get(n["response_id"])
        if not r or not r["active"]:
            continue
        p = probs.get(r.get("uid"), {})
        row = {"annotator_id": n["annotator_id"], "lang": r.get("lang"),
               "uid": r.get("uid"), "topic": p.get("topic"), "model": r.get("model"),
               "response_id": n["response_id"]}
        row.update({d: n.get(d) for d in DIMS})
        selected = n.get("error_tags") or []
        row.update({"flag": n.get("flag"), "unsure": n.get("unsure"), "comment": n.get("comment"),
                    "error_tags": [key for key in ERROR_TAGS if key in selected],
                    **{"tag_" + key: int(key in selected) for key in ERROR_TAGS},
                    "seconds": n.get("seconds"),
                    "text_changed": n.get("text_hash") not in (None, r.get("text_hash")),
                    "gold_answer": p.get("gold_answer"), "predicted_answer": r.get("predicted_answer"),
                    "updated_at": n.get("updated_at")})
        for d in DIMS:
            row[d + "_evidence"] = "  |  ".join(h.get("text", "") for h in (n.get("highlights") or []) if h.get("dim") == d)
        row["highlights"] = json.dumps(n.get("highlights") or [], ensure_ascii=False)
        rows.append(row)
    rows.sort(key=lambda x: (x["lang"] or "", probs.get(x["uid"], {}).get("sort_order", 0), x["model"] or "", x["annotator_id"]))

    if rows:
        with open(os.path.join(a.out, "annotations.csv"), "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            for row in rows:
                labels = " | ".join(ERROR_TAGS[key] for key in row["error_tags"])
                w.writerow({**row, "error_tags": labels})
    json.dump(rows, open(os.path.join(a.out, "annotations.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(hist, open(os.path.join(a.out, "history.json"), "w", encoding="utf-8"), ensure_ascii=False)

    with open(os.path.join(a.out, "agreement.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["lang", "dimension", "units", "alpha_ordinal", "exact_agreement"])
        for lang in ("bn", "en"):
            by = collections.defaultdict(list)
            for r in rows:
                if r["lang"] == lang:
                    by[r["response_id"]].append(r)
            for d in DIMS:
                units = [[x[d] for x in l if x[d] is not None] for l in by.values()]
                units = [u for u in units if len(u) >= 2]
                al = kripp_alpha_ordinal(units)
                ex = sum(1 for u in units if len(set(u)) == 1) / len(units) if units else None
                w.writerow([lang, d, len(units), "" if al is None else round(al, 4), "" if ex is None else round(ex, 4)])

    with open(os.path.join(a.out, "per_model_means.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["lang", "model", "n"] + DIMS)
        g = collections.defaultdict(list)
        for r in rows:
            g[(r["lang"], r["model"])].append(r)
        for (lang, m), l in sorted(g.items(), key=lambda x: (x[0][0] or "", x[0][1] or "")):
            w.writerow([lang, m, len(l)] + [
                round(sum(x[d] for x in l if x[d] is not None) / max(1, sum(1 for x in l if x[d] is not None)), 3) for d in DIMS])

    print(f"{len(rows)} annotations, {len(hist)} history rows -> {a.out}")


if __name__ == "__main__":
    main()
