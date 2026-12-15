#!/usr/bin/env python3
"""Add approved items (the question pilot, plan 9.10) to the participation record.

    ADMIN_TOKEN=… python3 pipeline/post_items.py https://api.atlasiran.org data/items/<uid>.json <approver>

Every item in the file must already be approved by a person; the record shows it at once. Items whose text is
already on the target are skipped, so running it twice adds nothing. The token is read from the environment only.
"""
import json, os, sys, urllib.request


def call(method, url, token=None, body=None):
    headers = {"User-Agent": "constitutions-items", "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, method=method, headers=headers,
                                 data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b"null")


def main(api, path, approver):
    token = os.environ.get("ADMIN_TOKEN", "")
    if not token:
        sys.exit("ADMIN_TOKEN is not set")
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    api = api.rstrip("/")
    have = {c["body"] for c in call("GET", f"{api}/api/comments?target={doc['target']}")["items"] if c["kind"] == "item"}
    added = 0
    for it in doc["items"]:
        if it["body"] in have:
            continue
        call("POST", f"{api}/admin/api/item", token, {"target": doc["target"], "body": it["body"], "context": it.get("context"),
                                                       "basis": it.get("basis"), "moderator": approver})
        added += 1
    print(f"{added} added, {len(doc['items']) - added} already there")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
