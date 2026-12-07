#!/usr/bin/env python3
"""Pick the problems to annotate (once), stratified by topic.

Only problems that have responses in EVERY given source are eligible, so the
Bangla and English tabs show the same problems.

    python3 tools/pick_problems.py --n 20 \
        --source "human_evaluation/*_visual_problem_raw.csv:diagram_bangla_reasoning" \
        --source "model_raw_output/*_visual_problem_raw.csv:diagram" \
        --out problems_selected.txt

The output is a plain text file, one uid per line, in display order. Edit it
by hand if madam wants different problems -- every later step reads it.
"""
import argparse
import collections
import csv
import glob
import random
import sys

csv.field_size_limit(10 ** 9)


def rows_of(spec):
    pattern, _, prompt = spec.partition(":")
    for f in sorted(glob.glob(pattern)):
        if f.endswith(".bak.csv"):
            continue
        with open(f, encoding="utf-8-sig") as fh:
            for r in csv.DictReader(fh):
                if not prompt or r.get("prompt_type") == prompt:
                    yield r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", action="append", required=True, help="GLOB[:prompt_type]")
    ap.add_argument("--n", type=int, default=20)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--out", default="problems_selected.txt")
    a = ap.parse_args()

    sets, info = [], {}
    for spec in a.source:
        uids = set()
        for r in rows_of(spec):
            uids.add(r["uid"])
            info.setdefault(r["uid"], r)
        sets.append(uids)
    common = set.intersection(*sets)
    if not common:
        sys.exit("No problem appears in every source.")

    by_topic = collections.defaultdict(list)
    for u in sorted(common):
        by_topic[(info[u].get("topic") or "other").strip()].append(u)
    rnd = random.Random(a.seed)
    for v in by_topic.values():
        rnd.shuffle(v)

    # round-robin over topics -> as balanced as the data allows
    picked, topics = [], sorted(by_topic)
    while len(picked) < a.n and any(by_topic.values()):
        for t in topics:
            if by_topic[t] and len(picked) < a.n:
                picked.append(by_topic[t].pop())
    picked.sort(key=lambda u: ((info[u].get("topic") or ""), u))

    with open(a.out, "w", encoding="utf-8") as f:
        f.write("\n".join(picked) + "\n")
    print(f"eligible: {len(common)}  picked: {len(picked)} -> {a.out}")
    print(dict(collections.Counter((info[u].get("topic") or "other") for u in picked)))


if __name__ == "__main__":
    main()
