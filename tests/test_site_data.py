"""Checks on the browser payload (python3 -m unittest discover tests)."""
import hashlib, json, os, unittest
from collections import defaultdict

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = R + "/site/data"


def load(name):
    with open(f"{S}/{name}", encoding="utf-8") as f:
        return json.load(f)


class ArticleAnchors(unittest.TestCase):
    """Plan 9.0: every article has an id comments can attach to, and the sha of its text."""

    @classmethod
    def setUpClass(cls):
        cls.articles = load("articles.json")

    def test_ids_unique(self):
        ids = [a["id"] for a in self.articles]
        self.assertEqual(len(ids), len(set(ids)))

    def test_ids_count_up_within_each_document(self):
        by_doc = defaultdict(list)
        for a in self.articles:
            doc, _, k = a["id"].rpartition(":")
            self.assertEqual(doc, a["doc"])
            by_doc[doc].append(int(k))
        for doc, ks in by_doc.items():
            self.assertEqual(ks, list(range(1, len(ks) + 1)), doc)

    def test_sha_shape(self):
        for a in self.articles:
            self.assertRegex(a["sha"], r"^[0-9a-f]{16}$")

    def test_sha_matches_full_text_where_published_whole(self):
        # Edition series keep their full text in the payload, so their sha can be checked here.
        full = {u for s in load("editions.json").values() for u in s["docs"]}
        checked = 0
        for a in self.articles:
            if a["doc"] in full:
                self.assertEqual(a["sha"], hashlib.sha256(a["text"].encode()).hexdigest()[:16], a["id"])
                checked += 1
        self.assertGreater(checked, 0)

    def test_sha_agrees_with_topic_tags(self):
        # The topic tags record the same hash per article, in the same order.
        for f in os.listdir(R + "/data/topics"):
            with open(f"{R}/data/topics/{f}", encoding="utf-8") as h:
                tags = json.load(h)
            ours = [a["sha"] for a in self.articles if a["doc"] == tags["uid"]]
            if ours:
                self.assertEqual(ours, [x["sha"] for x in tags["articles"]], tags["uid"])


class WorkerTargets(unittest.TestCase):
    """Plan 9.9: the participation Worker accepts comments only on these documents and articles."""

    def test_worker_targets_match_the_site(self):
        import sys
        sys.path.insert(0, R + "/pipeline")
        from worker_targets import OUT, targets
        with open(OUT, encoding="utf-8") as f:
            self.assertEqual(json.load(f), targets(), "run pipeline/worker_targets.py, then redeploy the Worker")


if __name__ == "__main__":
    unittest.main()
