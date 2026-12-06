-- The participation record (plan 9.1). What is never stored: a handle, a platform id, a link to a post, an
-- address, a time of day. People appear only as keys that differ per target (author) and per item (voter).

-- What a contribution is about: a document ("<uid>") or an article ("<uid>:<k>", the id in site/data/articles.json)
CREATE TABLE targets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('doc', 'article')),
  doc TEXT NOT NULL
);

CREATE TABLE contributions (
  id TEXT PRIMARY KEY,                       -- random, 16 hex characters
  target TEXT NOT NULL REFERENCES targets(id),
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'amendment', 'public_post')),
  channel TEXT NOT NULL CHECK (channel IN ('web', 'telegram', 'x', 'instagram',
                                           'public_telegram', 'public_x', 'public_instagram')),
  author TEXT NOT NULL,                      -- HMAC(AUTHOR_SECRET, "author:<target>:<principal>"), 12 hex
  parent TEXT REFERENCES contributions(id),
  body TEXT NOT NULL,
  proposed TEXT,                             -- amendments (10.1): the proposed text
  reason TEXT,                               --   why
  evidence TEXT,                             --   sources, optional
  doc_version TEXT,                          -- the document's version the writer read
  sha TEXT,                                  -- the article text's sha the writer read
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'held', 'visible', 'rejected', 'withdrawn')),
  status_reason TEXT,
  day TEXT NOT NULL                          -- UTC day, YYYY-MM-DD
);
CREATE INDEX contributions_target ON contributions (target, status);
CREATE INDEX contributions_status ON contributions (status, day);

CREATE TABLE votes (
  contribution TEXT NOT NULL REFERENCES contributions(id),
  voter TEXT NOT NULL,                       -- HMAC(AUTHOR_SECRET, "vote:<contribution>:<principal>"), 16 hex
  value INTEGER NOT NULL CHECK (value IN (-1, 0, 1)),   -- 0 is «هنوز نمی‌دانم»
  channel TEXT NOT NULL,
  PRIMARY KEY (contribution, voter)
);

CREATE TABLE moderation_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  contribution TEXT NOT NULL,
  action TEXT NOT NULL,                      -- visible, held, rejected, withdrawn, purged
  rule TEXT,
  actor TEXT NOT NULL,                       -- "screen", "author", or the moderator's name
  day TEXT NOT NULL
);

-- «دیگر نه» from the robot (9.7): a salted hash of the person, nothing else
CREATE TABLE stops (
  key TEXT PRIMARY KEY,
  day TEXT NOT NULL
);
