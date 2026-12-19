"""Publish the reviewed sample_20 bundle. The default check is offline."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile

import replace_problem as rp
import supa

BEFORE = "4c54e8c449b032e2b7b0592360622f8517ee1fa6ef3fda8f4f10fe68d7a69787"
BEFORE_PREDICTION_REVIEW = "56f1b37b9b89b74d7bdc1aa1e17f432e905fe5891f2c6ac54d9f34d21461425d"
BEFORE_RERUN = "613210210c6d06c45825c2b6912f176445e33d96fac51d40cb73517a1164b660"
AFTER = "9728181a9f2e6b942a5ecb11a87ebfa284788e2edf6be6ca507d42f0b28fabd9"
SLOTS = {"1304": "3471", "5367": "1676"}


def stamp(site):
    ordered = {table: sorted(site[table], key=lambda row: row[field])
               for table, field in (("problems", "uid"), ("responses", "response_id"))}
    data = json.dumps(ordered, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def snapshot(site):
    return {
        "problems": {p["uid"]: p for p in site["problems"]},
        "responses": {r["response_id"]: {k: v for k, v in r.items() if k != "output"}
                      for r in site["responses"]},
    }


def local_bundle():
    site = rp.load(rp.ROOT / rp.JSON)
    rp.validate(site)
    rp.require(stamp(site) == AFTER, "The reviewed sample_20 bundle has changed. Stop and check it.")
    rp.require(rp.selection(site) == (rp.ROOT / rp.LIST).read_text().splitlines(), "Selection mismatch")
    images = {}
    for q in site["problems"]:
        image = rp.ROOT / rp.IMAGES / q["diagram"]
        rp.require(image.is_file(), f"Missing {image}")
        if q["uid"] in SLOTS.values():
            blob = image.read_bytes()
            rp.require(hashlib.sha256(blob).hexdigest() == IMAGE_HASHES[q["uid"]], f"Check {image}")
            images[image.name] = blob
    return site, images


def backup(live, target, images):
    parent = Path.home() / ".banglageo" / "replacements"
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix="sample20_remote_", dir=parent))
    print(f"Private backup: {folder}")
    for filename, data in (("remote_before", live), ("target", target)):
        (folder / (filename + ".json")).write_bytes(rp.encode(data))
    for table, order in (("annotations", "annotator_id,response_id"), ("annotation_history", "id")):
        records = supa.select_all(table, "*", "&order=" + order)
        out = folder / (table + ".json")
        out.write_bytes(rp.encode(records))
        rp.require(rp.load(out) == records, f"Could not verify {table} backup")
        print(f"Backed up {len(records)} {table} rows")
    for q in live["problems"]:
        if q["uid"] in SLOTS:
            old = rp.ROOT / rp.IMAGES / q["diagram"]
            if old.exists():
                shutil.copyfile(old, folder / old.name)
    for name, blob in images.items():
        (folder / name).write_bytes(blob)


def publish(apply=False):
    target, images = local_bundle()
    project = supa._env()[0]
    configured = supa._site_url()
    rp.require(configured and configured == project, "Supabase URL must match this site's config.js")
    print(f"Checking {project}")
    live = rp.read_remote()
    current = stamp(live)
    if current != AFTER:
        rp.require(current in (BEFORE, BEFORE_PREDICTION_REVIEW, BEFORE_RERUN), "Unexpected active Supabase data. Stopped without writing.")
        rp.require(apply, "Supabase still has the old set. Run --apply after installing sync_sample_20.sql.")
        retained = len(rp.manifest(live).keys() & rp.manifest(target).keys())
        print(f"Keeping {retained} response IDs. Archiving {480-retained} previous IDs.")
        args = dict(p_before=snapshot(live), p_after=target)
        rp.require(supa.rpc("sync_sample_20", dict(args, p_preview=True)) == "ready",
                   "Database preflight failed")
        backup(live, target, images)
        for name, blob in images.items():
            rp.ensure_image(name, blob)
        rp.require(supa.rpc("sync_sample_20", dict(args, p_preview=False)) == "synced",
                   "No confirmation from Supabase. Check with --verify.")
    for name, blob in images.items():
        rp.ensure_image(name, blob, upload=False)
    rp.verify_remote(target)
    print("Verified Supabase: 20 active questions, 480 responses, both replacement diagrams.")
    print("Rerun verified: 400 selected outputs plus 80 GPT/Gemini responses. LLaVA label: llava_2_8b.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--apply", action="store_true", help="Back up and publish the reviewed replacement")
    action.add_argument("--verify", action="store_true", help="Read-only Supabase comparison")
    args = parser.parse_args()
    if args.apply or args.verify:
        publish(args.apply)
    else:
        local_bundle()
        print("Local sample_20 verified: 20 questions, 480 responses. No network calls.")


IMAGE_HASHES = {'3471': 'fd313d99a0e890302a2f647625a107f96e588314a953269c73a7f3290c5b58ae', '1676': '427bebc82cc51099cba2879e1c069fc364207ff3d446664cbd5936f222560aed'}

if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as exc:
        sys.exit(f"Stopped: {exc}")
