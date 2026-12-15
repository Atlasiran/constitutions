#!/usr/bin/env python3
"""The comment targets the participation Worker accepts (plan 9.9): every document of the catalogue, with the number of
its articles, so a comment can only go to a document or an article that exists.

    python3 pipeline/worker_targets.py        # site/data → worker/core/src/targets.json

Run it after build_site.py whenever the articles change, then redeploy the Worker. tests/test_site_data.py fails while
the two disagree.
"""
import json, os
from collections import Counter

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = R + "/worker/core/src/targets.json"


def targets():
    with open(R + "/site/data/catalog.json", encoding="utf-8") as f:
        docs = [d["uid"] for d in json.load(f)]
    with open(R + "/site/data/articles.json", encoding="utf-8") as f:
        counts = Counter(a["id"].rpartition(":")[0] for a in json.load(f))
    return {uid: counts.get(uid, 0) for uid in sorted(docs)}


if __name__ == "__main__":
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(targets(), f, ensure_ascii=False, indent=0, sort_keys=True)
        f.write("\n")
    print(OUT)
