#!/usr/bin/env python3
"""Upload model responses (and their problems + diagrams).

Run it again at ANY time, even while annotators are working:
  * new responses are added, and annotators see them after a refresh banner;
  * responses that are already there and unchanged are skipped;
  * a response whose text changed is updated, and the annotations made on
    the old text are flagged as "text changed" (highlights may be off).
Nothing is ever deleted.

Examples (run from the experiment folder that has human_evaluation/, data/):

  # Bangla reasoning, 10 models
  python3 tools/push_responses.py --lang bn \
      --files "human_evaluation/*_visual_problem_raw.csv" --prompt diagram_bangla_reasoning \
      --problems problems_selected.txt --data-dir data

  # English reasoning (CoT-EN, image + question)
  python3 tools/push_responses.py --lang en \
      --files "model_raw_output/*_visual_problem_raw.csv" --prompt diagram \
      --problems problems_selected.txt --data-dir data

  # later: two new models only
  python3 tools/push_responses.py --lang bn --models deepseek_vl2 kimi_vl_a3b_instruct ...

  # no Supabase yet: write a demo file for the offline preview instead
  python3 tools/push_responses.py ... --demo demo/demo_data.json
"""
import argparse
import csv
import glob
import hashlib
import json
import os
import shutil
import sys
import unicodedata
from pathlib import Path

csv.field_size_limit(10 ** 9)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

DEFAULT_EXCLUDE = {"paligemma2_10b"}   # excluded from the paper


def model_of(path):
    return os.path.basename(path).split("_visual_problem_raw")[0].split("_raw")[0]


def check_site(apply=False):
    """Validate the exact site bundle before an optional database upload."""
    root = Path(__file__).resolve().parent.parent
    bundle = root / "demo"
    with (bundle / "demo_data.json").open(encoding="utf-8") as fh:
        data = json.load(fh)
    questions = {p["uid"]: p for p in data["problems"]}
    rows = data["responses"]
    selected = (root / "problems_selected.txt").read_text(encoding="utf-8").splitlines()
    if not questions or list(questions) != selected or len(questions) != len(data["problems"]):
        raise ValueError("Question order or IDs differ from problems_selected.txt")
    images = {}
    for p in questions.values():
        image = p["diagram"]
        if not image or Path(image).name != image or not (bundle / "diagrams" / image).is_file():
            raise ValueError(f"Missing diagram for {p['uid']}")
        images[image] = str(bundle / "diagrams" / image)
    prompts = {"bn": "diagram_bangla_reasoning", "en": "diagram"}
    seen = set()
    for row in rows:
        uid, lang, model = row["uid"], row["lang"], row["model"]
        rid = f"{uid}::{lang}::{model}"
        body = row["output"]
        if (uid not in questions or not model or lang not in prompts or row["prompt_type"] != prompts[lang]
                or rid in seen or row["response_id"] not in (rid, rid + "::" + row["text_hash"])
                or not body.strip()
                or hashlib.md5(body.encode("utf-8")).hexdigest() != row["text_hash"]):
            raise ValueError(f"Invalid response {rid}")
        seen.add(rid)
    models = {r["model"] for r in rows}
    if not rows or len(rows) != len(questions) * len(models) * len(prompts):
        raise ValueError("Some models are missing a response for a problem or language")
    print(f"Verified {len(questions)} problems, {len(images)} diagrams, {len(models)} model labels, {len(rows)} responses")
    if apply:
        upload(questions, rows, images)


def main():
    if sys.argv[1:2] == ["--site-bundle"]:
        if sys.argv[2:] not in ([], ["--upload"]):
            raise SystemExit("Use --site-bundle to validate, or --site-bundle --upload to publish.")
        check_site(apply=bool(sys.argv[2:]))
        return
    ap = argparse.ArgumentParser()
    ap.add_argument("--lang", required=True, choices=["bn", "en"])
    ap.add_argument("--files", required=True, help="glob of raw output CSVs (one file per model)")
    ap.add_argument("--prompt", required=True, help="prompt_type to take from those files")
    ap.add_argument("--problems", required=True, help="problems_selected.txt (one uid per line)")
    ap.add_argument("--data-dir", default="data", help="folder that holds diagrams/ referenced by the CSVs")
    ap.add_argument("--models", nargs="*", help="only these models")
    ap.add_argument("--exclude", nargs="*", default=sorted(DEFAULT_EXCLUDE))
    ap.add_argument("--demo", help="write/extend an offline demo JSON instead of uploading")
    a = ap.parse_args()

    order = [l.strip() for l in open(a.problems, encoding="utf-8") if l.strip()]
    wanted = set(order)
    # The shipped list uses dataset IDs. Older CSV exports use different
    # source IDs and hashes, so use the actual question and diagram for joins.
    canonical = {}
    def identity(row):
        text = unicodedata.normalize("NFC", "".join((row.get("problem") or "").split()))
        image = (row.get("diagram_image_path") or row.get("diagram") or "").replace(chr(92), "/")
        return text, image.rsplit("/", 1)[-1]
    if order and all(uid.isdecimal() for uid in order):
        path = Path(a.problems).resolve().parent / "demo" / "demo_data.json"
        with path.open(encoding="utf-8") as fh:
            canonical = {identity(q): q for q in json.load(fh)["problems"] if q["uid"] in wanted}
        if len(canonical) != len(order):
            ap.error("The numeric selection must match unique problems in demo/demo_data.json")

    problems, responses, skipped = {}, [], []
    for f in sorted(glob.glob(a.files)):
        if f.endswith(".bak.csv"):
            continue
        m = model_of(f)
        if (a.models and m not in a.models) or m in (a.exclude or []):
            continue
        with open(f, encoding="utf-8-sig") as fh:
            rows = [r for r in csv.DictReader(fh)
                    if r.get("prompt_type") == a.prompt and
                    (identity(r) in canonical if canonical else r.get("uid") in wanted)]
        if not rows:
            skipped.append(m)
            continue
        for r in rows:
            ref = canonical.get(identity(r))
            u = ref["uid"] if ref else r["uid"]
            problems.setdefault(u, {
                "uid": u, "sort_order": order.index(u) + 1,
                "topic": (r.get("topic") or "").strip(),
                "class_level": (r.get("class_level") or "").strip(),
                "problem": (r.get("problem") or "").strip(),
                "options": (r.get("options") or "").strip(),
                "diagram": os.path.basename((r.get("diagram_image_path") or "").strip()) or None,
                "gold_answer": (r.get("gold_answer") or "").strip(),
                "_diagram_path": (r.get("diagram_image_path") or "").strip(),
            })
            if ref:
                problems[u].update(ref)
            out = r.get("model_raw_output") or ""
            responses.append({
                "response_id": f"{u}::{a.lang}::{m}", "uid": u, "lang": a.lang, "model": m,
                "prompt_type": a.prompt, "output": out,
                "predicted_answer": (r.get("predicted_answer") or "").strip(),
                "text_hash": hashlib.md5(out.encode("utf-8")).hexdigest(),
            })

    if len({r["response_id"] for r in responses}) != len(responses):
        ap.error("Duplicate model response for a selected question. Check the input files.")
    missing = wanted - set(problems)
    print(f"[{a.lang}] models: {sorted({r['model'] for r in responses})}")
    print(f"[{a.lang}] problems: {len(problems)}/{len(order)}  responses: {len(responses)}")
    if missing:
        print(f"  !! {len(missing)} selected problem(s) have no response in these files")
    if skipped:
        print(f"  (no '{a.prompt}' rows for: {skipped})")

    diag_src = {}
    for p in problems.values():
        rel = p.pop("_diagram_path")
        if p["diagram"]:
            for cand in (os.path.join(a.data_dir, rel), os.path.join(a.data_dir, "diagrams", p["diagram"])):
                if os.path.exists(cand):
                    diag_src[p["diagram"]] = cand
                    break
            else:
                print(f"  !! diagram not found: {rel}")

    if a.demo:
        write_demo(a.demo, problems, responses, diag_src)
        return
    upload(problems, responses, diag_src)


def write_demo(path, problems, responses, diag_src):
    d = {"problems": [], "responses": []}
    if os.path.exists(path):
        d = json.load(open(path, encoding="utf-8"))
    pm = {p["uid"]: p for p in d["problems"]}
    pm.update(problems)
    rm = {r["response_id"]: r for r in d["responses"]}
    for r in responses:
        rm[r["response_id"]] = r
    d = {"problems": sorted(pm.values(), key=lambda p: p["sort_order"]), "responses": list(rm.values())}
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    json.dump(d, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    ddir = os.path.join(os.path.dirname(os.path.abspath(path)), "diagrams")
    os.makedirs(ddir, exist_ok=True)
    for name, src in diag_src.items():
        shutil.copy(src, os.path.join(ddir, name))
    print(f"demo written: {path}  ({len(d['problems'])} problems, {len(d['responses'])} responses)")


def upload(problems, responses, diag_src):
    import supa
    supa.upsert("problems", list(problems.values()), "uid")

    have = {r["response_id"]: r["text_hash"]
            for r in supa.select_all("responses", "response_id,text_hash")}
    new = [r for r in responses if r["response_id"] not in have]
    changed = [r for r in responses if r["response_id"] in have and have[r["response_id"]] != r["text_hash"]]
    if changed:
        import datetime
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        for r in changed:
            r["updated_at"] = now
    supa.upsert("responses", new + changed, "response_id")
    print(f"responses: {len(new)} new, {len(changed)} changed, "
          f"{len(responses) - len(new) - len(changed)} unchanged")

    for name, src in diag_src.items():
        supa.upload_file("diagrams", name, src)
    print(f"diagrams uploaded: {len(diag_src)}")


if __name__ == "__main__":
    main()
