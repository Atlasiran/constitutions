#!/usr/bin/env python3
"""Archive the visible contributions from the participation API (plan 9.4).

    python3 pipeline/export_participation.py https://<participation-api>

Writes data/participation/visible.json: every visible comment with its target, pseudonym, day, text and vote tally
(tallies under five are withheld by the API). Git history keeps the earlier days. No key, address or status is in it.
"""
import json, os, sys, urllib.request

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = R + "/data/participation/visible.json"
KEYS = {"id", "target", "parent", "author", "kind", "channel", "body", "day", "sha", "doc_version", "votes"}


def main(base):
    req = urllib.request.Request(base.rstrip("/") + "/api/export", headers={"User-Agent": "constitutions-export"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.load(r)
    items = data["items"]
    for x in items:
        if set(x) != KEYS:
            sys.exit(f"unexpected fields in {x.get('id')}: {sorted(set(x) ^ KEYS)}")
    items.sort(key=lambda x: (x["target"], x["day"], x["id"]))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"day": data["day"], "items": items}, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"{len(items)} visible contributions on {len({x['target'] for x in items})} targets → {os.path.relpath(OUT, R)}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
