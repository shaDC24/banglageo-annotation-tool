#!/usr/bin/env python3
"""
Build data.json (+ copy diagrams/) from the model-output CSV.

Run:   python3 build_data.py
Edit the three paths below if your CSV / diagrams live elsewhere.

Expected CSV columns:
  uid, topic, problem, diagram_image_path, model, model_raw_output,
  predicted_answer, gold_answer
"""
import csv, json, os, shutil

# ---- edit these if needed ----
SRC_CSV  = "diagram_error_analysis_v2.csv"   # your CSV
SRC_DIR  = "."                                     # folder holding the diagram PNGs
OUT_DIR  = "."                                      # where data.json + diagrams/ go
# ------------------------------

DIAG_OUT = os.path.join(OUT_DIR, "diagrams")
os.makedirs(DIAG_OUT, exist_ok=True)

with open(SRC_CSV, encoding="utf-8") as f:
    rows = list(csv.DictReader(f))

problems, order = {}, []
for r in rows:
    uid = r["uid"].strip()
    if uid not in problems:
        problems[uid] = {
            "uid": uid,
            "topic": r["topic"].strip(),
            "problem": r["problem"].strip(),
            "diagram": os.path.basename(r["diagram_image_path"].strip()),
            "gold_answer": r["gold_answer"].strip(),
            "responses": [],
        }
        order.append(uid)
    problems[uid]["responses"].append({
        "model": r["model"].strip(),
        "model_raw_output": r["model_raw_output"],
        "predicted_answer": r["predicted_answer"].strip(),
    })

data = [problems[u] for u in order]

copied, missing = set(), []
for p in data:
    src = os.path.join(SRC_DIR, p["diagram"])
    if os.path.exists(src):
        shutil.copy(src, os.path.join(DIAG_OUT, p["diagram"])); copied.add(p["diagram"])
    else:
        missing.append(p["diagram"])

with open(os.path.join(OUT_DIR, "data.json"), "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, indent=1)

print(f"problems: {len(data)}  responses: {sum(len(p['responses']) for p in data)}")
print(f"diagrams copied: {len(copied)}  missing: {missing}")
