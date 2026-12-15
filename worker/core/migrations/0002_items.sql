-- Items (the question pilot, 15 Dec 2026): short statements about a document that people answer with a vote, and can
-- comment on. An AI may propose them; a person approves each one before it is shown, so an item comes from the editor
-- ('editor' channel, author 'atlas'), never from a visitor. `reason` holds what the draft says now, `evidence` the
-- basis (a topic of the Sartori layers). SQLite cannot change a CHECK, so the table is rebuilt, and votes with it: the
-- new tables point at each other from the start, and the old ones are dropped children first, so no reference is
-- ever left dangling (a deferred foreign-key violation would not be cleared by the renames).
PRAGMA defer_foreign_keys = true;

CREATE TABLE contributions_new (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL REFERENCES targets(id),
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'amendment', 'public_post', 'item')),
  channel TEXT NOT NULL CHECK (channel IN ('web', 'telegram', 'x', 'instagram',
                                           'public_telegram', 'public_x', 'public_instagram', 'editor')),
  author TEXT NOT NULL,
  parent TEXT REFERENCES contributions_new(id),
  body TEXT NOT NULL,
  proposed TEXT,
  reason TEXT,
  evidence TEXT,
  doc_version TEXT,
  sha TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'held', 'visible', 'rejected', 'withdrawn')),
  status_reason TEXT,
  day TEXT NOT NULL
);
INSERT INTO contributions_new (id, target, kind, channel, author, parent, body, proposed, reason, evidence,
                               doc_version, sha, status, status_reason, day)
  SELECT id, target, kind, channel, author, parent, body, proposed, reason, evidence,
         doc_version, sha, status, status_reason, day FROM contributions;
CREATE TABLE votes_new (
  contribution TEXT NOT NULL REFERENCES contributions_new(id),
  voter TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value IN (-1, 0, 1)),
  channel TEXT NOT NULL,
  PRIMARY KEY (contribution, voter)
);
INSERT INTO votes_new (contribution, voter, value, channel) SELECT contribution, voter, value, channel FROM votes;

DROP TABLE votes;
DROP TABLE contributions;
-- the renames rewrite the references: votes_new and the parent column then point at contributions
ALTER TABLE contributions_new RENAME TO contributions;
ALTER TABLE votes_new RENAME TO votes;
CREATE INDEX contributions_target ON contributions (target, status);
CREATE INDEX contributions_status ON contributions (status, day);
