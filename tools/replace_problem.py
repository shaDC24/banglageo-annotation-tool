"""Replace one VisGeo item in the local site and Supabase. Defaults to offline preview."""
import argparse
import csv
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import unicodedata
import urllib.parse

import supa

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT.parents[1] / "Code" / "Thesis-Geometry"
PROMPTS = {"bn": "diagram_bangla_reasoning", "en": "diagram"}
TOPICS = {"plane geometry": "geometry", "coordinate geometry": "co-ordinate geometry",
          "solid geometry": "solid-geometry"}
JSON = "demo/demo_data.json"
LIST = "problems_selected.txt"
IMAGES = "demo/diagrams"
csv.field_size_limit(10**8)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def encode(value):
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def text(value):
    return unicodedata.normalize("NFC", "".join((value or "").split()))


def answer(value):
    return re.sub(r"^[কখগঘ][.)।]", "", (value or "").strip()).strip()


def name(value):
    return (value or "").strip().replace("\\", "/").rsplit("/", 1)[-1]


def digest(output):
    return hashlib.md5(output.encode("utf-8")).hexdigest()


def source(project, uid):
    dataset = project / "DATASET"
    hits = [r for r in rows(dataset / "final_merged_full_dataset.csv") if r["ID"] == uid]
    require(len(hits) == 1, f"Expected one main dataset row for ID {uid}, found {len(hits)}")
    row = hits[0]
    image = name(row["Diagram_Image"])
    require(image.lower().endswith(".png") and image not in (".", ".."),
            f"{uid} needs a diagram in DATASET/diagrams")
    path = dataset / "diagrams" / image
    require(path.is_file() and path.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"),
            f"Missing or invalid diagram: {path}")
    require(text(row["Problem_Text_BN"]) and text(row["Answer"]), "Question or gold answer missing")
    return row, path


def collect(row, models, directories, retained, option_text):
    """Join on Bengali text AND diagram. Historical source IDs have shifted."""
    found = {k: (r, option_text) for k, r in retained.items()}
    statuses = {}
    conflicts = set()
    target = (text(row["Problem_Text_BN"]), name(row["Diagram_Image"]))
    expected = {(m, lang) for m in models for lang in PROMPTS}
    languages = {v: k for k, v in PROMPTS.items()}
    for folder in dict.fromkeys(p.resolve() for p in directories):
        if not folder.is_dir():
            continue
        for path in sorted(folder.glob("*_visual_problem_raw*.csv")):
            model = path.name.split("_visual_problem_raw")[0]
            if model not in models or ".bak." in path.name.lower() or path.stat().st_size <= 3:
                continue
            for r in rows(path):
                lang = languages.get(r.get("prompt_type"))
                if not lang or (text(r.get("problem")), name(r.get("diagram_image_path"))) != target:
                    continue
                pair = (model, lang)
                if pair in retained:
                    continue
                context = f"{path.name} ({lang})"
                require(text(answer(r.get("gold_answer"))) == text(answer(row["Answer"])),
                        f"Gold answer mismatch in {context}. Check the dataset and CSV.")
                options = (r.get("options") or "").strip()
                require(not options or text(options) == text(row["Options"]), f"Option mismatch in {context}")
                out = (r.get("model_raw_output") or "").replace("\r\n", "\n").replace("\r", "\n")
                require(out.strip() and not out.lstrip().upper().startswith("[ERROR"),
                        f"Empty or failed generation in {context}")
                result = dict(uid=row["ID"], model=model, lang=lang, prompt_type=PROMPTS[lang],
                              response_id=f"{row['ID']}::{lang}::{model}", output=out,
                              predicted_answer=(r.get("predicted_answer") or "").strip(), text_hash=digest(out))
                if pair in found and found[pair] != (result, options):
                    conflicts.add(context)
                else:
                    found[pair] = result, options
                    statuses[pair] = r.get("extraction_status", "")
    print(f"Matched {len(found)}/{len(expected)} responses for {row['ID']}.")
    for lang in PROMPTS:
        missing = sorted(m for m, l in expected - found.keys() if l == lang)
        if missing:
            print(f"Missing {lang}: {', '.join(missing)}")
    require(not conflicts, "Conflicting duplicate outputs: " + ", ".join(sorted(conflicts)))
    require(found.keys() == expected, "Incomplete input. Supply matching CSVs with --raw-dir.")
    opts = {text(o) for _, o in found.values()}
    require(len(opts) == 1, "Models saw different answer options")
    for (m, lang), status in statuses.items():
        if status not in ("ok", "ok_boxed") or not found[m, lang][0]["predicted_answer"]:
            print(f"Review {m} {lang}: extraction={status or 'unknown'} (raw output preserved)")
    return {k: v[0] for k, v in found.items()}, row["Options"].strip() if any(opts) else ""


def validate(site):
    questions = site["problems"]
    ids = {q["uid"] for q in questions}
    require(len(ids) == len(questions) == 20, "Expected 20 distinct problems")
    require(len(set(q["sort_order"] for q in questions)) == 20, "Duplicate sort order")
    models = {r["model"] for r in site["responses"]}
    require(len(models) == 12, "Expected 12 model labels")
    seen = set()
    for r in site["responses"]:
        rid = r["response_id"]
        base = f"{r['uid']}::{r['lang']}::{r['model']}"
        require(r["uid"] in ids and base not in seen and
                rid in (base, base + "::" + r["text_hash"]) and
                r["lang"] in PROMPTS and PROMPTS[r["lang"]] == r["prompt_type"] and
                r["output"].strip() and digest(r["output"]) == r["text_hash"], f"Invalid response: {rid}")
        seen.add(base)
    require({r["uid"] for r in site["responses"]} == ids, "Problem with no responses")
    return models


def prepare(root, project, old, new, extra):
    before = load(root / JSON)
    models = validate(before)
    ids = [q["uid"] for q in before["problems"]]
    require(ids == (root / LIST).read_text(encoding="utf-8-sig").splitlines(), "Selection file differs from site")
    staged = old not in ids and new in ids
    require(old != new and (staged or (old in ids and new not in ids)),
            "Select an old ID in the site and a new ID outside it, or finish an already staged pair")
    if len(before["responses"]) != 480:
        print(f'Current site contains {len(before["responses"])}/480 responses. Unrelated gaps will remain unchanged.')
    for p in before["problems"]:
        require(p["diagram"] == name(p["diagram"]) and (root / IMAGES / p["diagram"]).is_file(),
                f"Invalid current diagram for {p['uid']}")
    row, image = source(project, new)
    old_q = before["problems"][ids.index(new if staged else old)]
    retained = {(r["model"], r["lang"]): r for r in before["responses"] if r["uid"] == new}
    if staged:
        require(text(old_q["problem"]) == text(row["Problem_Text_BN"]) and old_q["diagram"] == image.name
                and text(answer(old_q["gold_answer"])) == text(answer(row["Answer"])),
                "Staged question does not match the main dataset")
        print(f"Staged replacement. Keeping {len(retained)} existing responses for {new}.")
    require(not any(text(p["problem"]) == text(row["Problem_Text_BN"]) and p["diagram"] == image.name
                    for p in before["problems"] if p["uid"] != new), "This question and diagram are already present")
    require(all(x.is_dir() for x in extra), "Every --raw-dir must be a directory")
    code = project / "CODE_BASE"
    print(f"Slot {old_q['sort_order']}: {old} -> {new}, {image.name}, gold={row['Answer']}")
    results, options = collect(row, models, [code / "human_evaluation", code / "model_raw_output", *extra], retained, old_q["options"])
    q = dict(uid=new, sort_order=old_q["sort_order"], class_level=row["Class"].strip(),
             topic=TOPICS.get(row["Type"].strip().lower(), row["Type"].strip()),
             problem=row["Problem_Text_BN"].strip(), options=options, diagram=image.name,
             gold_answer=row["Answer"].strip() if options else answer(row["Answer"]))
    if staged:
        q = old_q
    remaining = results.copy()
    responses = []
    for r in before["responses"]:
        if r["uid"] in (old, new):
            responses.append(remaining.pop((r["model"], r["lang"])))
        else:
            responses.append(r)
    responses.extend(remaining[k] for k in sorted(remaining))
    after = dict(before, problems=[q if p["uid"] == old else p for p in before["problems"]], responses=responses)
    print(f"Proposed bundle: 20 questions, {len(responses)} active responses.")
    validate(after)
    dest = root / IMAGES / image.name
    require(not dest.exists() or dest.read_bytes() == image.read_bytes(),
            "The site already has a different image under this filename")
    return before, after, image


def manifest(site):
    return {r["response_id"]: r["text_hash"] for r in site["responses"]}


def read_remote():
    live = supa.select_all("responses", "response_id,uid,model,lang,prompt_type,text_hash,output,predicted_answer",
                           "&active=eq.true&order=response_id")
    ids = {r["uid"] for r in live}
    questions = supa.select_all("problems", "uid,sort_order,topic,class_level,problem,options,diagram,gold_answer", "&order=uid")
    return dict(problems=[q for q in questions if q["uid"] in ids], responses=live)


def verify_remote(site):
    live = read_remote()
    for table, key in [("responses", "response_id"), ("problems", "uid")]:
        require(sorted(live[table], key=lambda x:x[key]) == sorted(site[table], key=lambda x:x[key]),
                f"Active Supabase {table} differ from the expected bundle")


def check_start(remote, before, after, old, new):
    # The operator may already have staged the replacement in Git.
    # Only the named slot can differ. Never overwrite an existing response.
    ids = set(selection(remote))
    require(old in ids or new in ids, "Neither ID is active in Supabase")
    for table, key in [("responses", "response_id"), ("problems", "uid")]:
        def other(site):
            return {r[key]:r for r in site[table] if r["uid"] not in (old,new)}
        require(other(remote) == other(before), f"Supabase drift outside this slot in {table}")
        expected = {r[key]:r for r in after[table] if r["uid"] == new}
        if old in selection(before):
            expected.update({r[key]:r for r in before[table] if r["uid"] == old})
            require(all(expected.get(r[key]) == r for r in remote[table] if r["uid"] == old),
                    "The old problem differs in Supabase")
        require(all(expected.get(r[key]) == r for r in remote[table] if r["uid"] == new),
                f"Conflicting Supabase {table} for the new ID")
    slot = next(p["sort_order"] for p in after["problems"] if p["uid"] == new)
    require(all(q["sort_order"] == slot for q in remote["problems"] if q["uid"] in (old,new)),
            "Supabase has the named question in a different slot")


def atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    try:
        tmp.replace(path)
    finally:
        if tmp.exists():
            tmp.unlink()


def selection(site):
    return [q["uid"] for q in site["problems"]]


def install(root, before, after, folder, old, new):
    """Complete a staged local update only when the server has the new set."""
    validate(before)
    validate(after)
    require(load(root / JSON) in (before, after), "Local site has changed since staging")
    require((root / LIST).read_text(encoding="utf-8-sig").splitlines() in (selection(before), selection(after)),
            "Selection changed since staging")
    verify_remote(after)
    q = next(p for p in after["problems"] if p["uid"] == new)
    require(q["diagram"] == name(q["diagram"]) and q["diagram"].endswith(".png"), "Invalid image name")
    image = root / IMAGES / q["diagram"]
    blob = (folder / "new.png").read_bytes()
    require(not image.exists() or image.read_bytes() == blob, "Local diagram collision")
    ensure_image(image.name, blob, upload=False)
    if not image.exists():
        atomic(image, blob)
    atomic(root / LIST, ("\n".join(selection(after)) + "\n").encode())
    atomic(root / JSON, encode(after))
    require(load(root / JSON) == after and (root / LIST).read_text().splitlines() == selection(after),
            "Local verification failed")
    require(image.read_bytes() == blob, "Diagram verification failed")
    print(f"Verified replacement {old} -> {new}. 20 active questions, {len(after['responses'])} active responses. "
          "Archived ratings are retained. Publish the local site changes separately.")


def ensure_image(filename, blob, upload=True):
    # Never overwrite another question's image. This site uses a public bucket.
    import urllib.error
    import urllib.request
    path = "/diagrams/" + urllib.parse.quote(filename, safe="")
    url = supa._env()[0] + "/storage/v1/object/public" + path
    try:
        with urllib.request.urlopen(url, timeout=40) as response:
            remote = response.read()
    except urllib.error.HTTPError as exc:
        if not upload or exc.code not in (400, 404):
            raise
        supa.request("POST", "/storage/v1/object" + path, raw=blob,
                     headers={"Content-Type": "image/png", "x-upsert": "false"})
        return ensure_image(filename, blob, upload=False)
    require(remote == blob, f"Supabase has different content for {filename}. No overwrite allowed.")


def backup(root, before, after, old, new, image, remote):
    # Keep raw annotations and history outside the web root and Git.
    parent = Path.home() / ".banglageo" / "replacements"
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix=f"{dt.datetime.now():%Y%m%d_%H%M%S}_{old}_{new}_", dir=parent))
    print(f"Backup: {folder}")
    shutil.copyfile(root / JSON, folder / "before.json")
    shutil.copyfile(root / LIST, folder / "selection.txt")
    (folder / "remote_before.json").write_bytes(encode(remote))
    for p in remote["problems"]:
        if p["uid"] == old and p["diagram"] == name(p["diagram"]):
            prev = root / IMAGES / p["diagram"]
            if prev.is_file():
                shutil.copyfile(prev, folder / "old.png")
    shutil.copyfile(image, folder / "new.png")
    (folder / "after.json").write_bytes(encode(after))
    for table, order in [("annotations", "annotator_id,response_id"), ("annotation_history", "id")]:
        data = supa.select_all(table, "*", "&order=" + order)
        (folder / (table + ".json")).write_bytes(encode(data))
        print(f"Backed up {len(data)} {table} rows")
    require(load(folder / "before.json") == before, "Site changed during backup")
    (folder / "plan.json").write_bytes(encode(dict(old=old, new=new, project=supa._env()[0])))
    return folder


def apply(root, before, after, image, old, new):
    q = next(p for p in after["problems"] if p["uid"] == new)
    remote = read_remote()
    check_start(remote, before, after, old, new)
    args = {"p_old": old, "p_question": q, "p_rows": [r for r in after["responses"] if r["uid"] == new],
            "p_expected": manifest(remote)}
    # Also checks that the migration is installed before any upload.
    require(supa.rpc("replace_site_problem", dict(args, p_preview=True)) == "ready",
            "Supabase preflight failed. Install supabase/replace_problem.sql first.")
    folder = backup(root, before, after, old, new, image, remote)
    ensure_image(q["diagram"], (folder / "new.png").read_bytes())
    try:
        require(supa.rpc("replace_site_problem", dict(args, p_preview=False)) == "replaced",
                "Supabase did not confirm replacement")
        install(root, before, after, folder, old, new)
    except (Exception, SystemExit, KeyboardInterrupt):
        print("Confirm the server state before retrying. If already committed, recover with:", file=sys.stderr)
        print(f'python tools/replace_problem.py --resume "{folder}"', file=sys.stderr)
        raise


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--old-id", help="Selected main dataset ID")
    ap.add_argument("--new-id", help="Replacement main dataset ID")
    ap.add_argument("--project", type=Path, default=PROJECT, help="Path to Thesis-Geometry")
    ap.add_argument("--raw-dir", type=Path, action="append", default=[],
                    help="Additional folder of model visual raw CSVs. Repeatable.")
    ap.add_argument("--apply", action="store_true", help="Back up, update Supabase and install the local bundle")
    ap.add_argument("--resume", type=Path, help="Finish local writes after a committed replacement")
    a = ap.parse_args()
    if a.resume:
        if a.old_id or a.new_id or a.apply or a.raw_dir:
            ap.error("Use --resume on its own")
        plan = load(a.resume / "plan.json")
        require(plan["project"] == supa._env()[0], "Different Supabase project")
        install(ROOT, load(a.resume / "before.json"), load(a.resume / "after.json"),
                a.resume, plan["old"], plan["new"])
        return
    if not all(x and re.fullmatch(r"[0-9]+", x) for x in (a.old_id, a.new_id)):
        ap.error("Supply numeric --old-id and --new-id")
    before, after, image = prepare(ROOT, a.project, a.old_id, a.new_id, a.raw_dir)
    if not a.apply:
        print("Preview only. No local or remote writes. Repeat with --apply to replace.")
        return
    apply(ROOT, before, after, image, a.old_id, a.new_id)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, csv.Error) as error:
        sys.exit(f"Stopped: {error}")
