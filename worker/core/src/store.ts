// The record on D1 (migrations/0001_init.sql). Days, never times of day.

export const today = () => new Date().toISOString().slice(0, 10);

export type Status = "pending" | "held" | "visible" | "rejected" | "withdrawn";

export interface Contribution {
  id: string;
  target: string;
  kind: "comment" | "amendment" | "public_post" | "item";
  channel: string;
  author: string;
  parent: string | null;
  body: string;
  doc_version: string | null;
  sha: string | null;
  /** Items: what the draft says now. */
  reason?: string | null;
  /** Items: the basis (a topic of the Sartori layers). */
  evidence?: string | null;
  status: Status;
  status_reason: string | null;
  day: string;
}

export interface Tally {
  n: number;
  up: number;
  down: number;
  unsure: number;
}

/** A vote count is shown only from this many votes up, so a handful of people can't be told apart. */
export const MIN_SHOWN = 5;

export function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ensureTarget(db: D1Database, target: string): Promise<void> {
  const colon = target.indexOf(":");
  await db.prepare("INSERT OR IGNORE INTO targets (id, kind, doc) VALUES (?, ?, ?)")
    .bind(target, colon < 0 ? "doc" : "article", colon < 0 ? target : target.slice(0, colon)).run();
}

export async function insertContribution(db: D1Database, c: Omit<Contribution, "status" | "status_reason" | "day">): Promise<void> {
  await ensureTarget(db, c.target);
  await db.prepare(`INSERT INTO contributions (id, target, kind, channel, author, parent, body, doc_version, sha, status, day)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
    .bind(c.id, c.target, c.kind, c.channel, c.author, c.parent, c.body, c.doc_version, c.sha, today()).run();
}

/** An item a person approved: shown at once, from the editor, never from a visitor (migrations/0002_items.sql). */
export async function insertItem(db: D1Database, i: { id: string; target: string; body: string; context: string | null;
                                                       basis: string | null; actor: string }): Promise<void> {
  await ensureTarget(db, i.target);
  await db.batch([
    db.prepare(`INSERT INTO contributions (id, target, kind, channel, author, body, reason, evidence, status, status_reason, day)
                VALUES (?, ?, 'item', 'editor', 'atlas', ?, ?, ?, 'visible', 'approved', ?)`)
      .bind(i.id, i.target, i.body, i.context, i.basis, today()),
    db.prepare("INSERT INTO moderation_log (contribution, action, rule, actor, day) VALUES (?, 'visible', 'item-approved', ?, ?)")
      .bind(i.id, i.actor, today()),
  ]);
}

export async function getContribution(db: D1Database, id: string): Promise<Contribution | null> {
  return await db.prepare("SELECT * FROM contributions WHERE id = ?").bind(id).first<Contribution>();
}

export async function setStatus(db: D1Database, id: string, status: Status, reason: string | null, actor: string): Promise<void> {
  await db.batch([
    db.prepare("UPDATE contributions SET status = ?, status_reason = ? WHERE id = ?").bind(status, reason, id),
    db.prepare("INSERT INTO moderation_log (contribution, action, rule, actor, day) VALUES (?, ?, ?, ?, ?)")
      .bind(id, status, reason, actor, today()),
  ]);
}

const TALLY = `(SELECT COUNT(*) FROM votes v WHERE v.contribution = c.id) AS n,
  (SELECT COUNT(*) FROM votes v WHERE v.contribution = c.id AND v.value = 1) AS up,
  (SELECT COUNT(*) FROM votes v WHERE v.contribution = c.id AND v.value = -1) AS down,
  (SELECT COUNT(*) FROM votes v WHERE v.contribution = c.id AND v.value = 0) AS unsure`;

type Row = Contribution & Tally;

/** What anyone may see of a contribution: no status, no vote count under MIN_SHOWN. */
export function publicView(r: Row) {
  return {
    id: r.id, target: r.target, parent: r.parent, author: r.author, kind: r.kind, channel: r.channel,
    body: r.body, day: r.day, sha: r.sha, doc_version: r.doc_version,
    ...(r.kind === "item" ? { context: r.reason ?? null, basis: r.evidence ?? null } : {}),
    votes: r.n >= MIN_SHOWN ? { n: r.n, up: r.up, down: r.down, unsure: r.unsure } : null,
  };
}

export async function visibleFor(db: D1Database, target: string) {
  const { results } = await db.prepare(`SELECT c.*, ${TALLY} FROM contributions c
                                         WHERE c.target = ? AND c.status = 'visible' ORDER BY c.day, c.rowid`)
    .bind(target).all<Row>();
  return results.map(publicView);
}

/** For the moderator: the latest visible contributions, newest first, to take one down. */
export async function visibleRecent(db: D1Database, limit = 300): Promise<Contribution[]> {
  const { results } = await db.prepare(`SELECT * FROM contributions WHERE status = 'visible'
                                         ORDER BY day DESC, rowid DESC LIMIT ?`).bind(limit).all<Contribution>();
  return results;
}

/** Visible contributions per target of one document: the document itself and its articles. */
export async function countsFor(db: D1Database, doc: string): Promise<Record<string, number>> {
  const { results } = await db.prepare(`SELECT target, COUNT(*) AS n FROM contributions
                                         WHERE status = 'visible' AND (target = ? OR target LIKE ?) GROUP BY target`)
    .bind(doc, `${doc}:%`).all<{ target: string; n: number }>();
  return Object.fromEntries(results.map((r) => [r.target, r.n]));
}

export async function tally(db: D1Database, id: string): Promise<Tally> {
  const r = await db.prepare(`SELECT ${TALLY} FROM contributions c WHERE c.id = ?`).bind(id).first<Tally>();
  return r ?? { n: 0, up: 0, down: 0, unsure: 0 };
}

export async function vote(db: D1Database, contribution: string, voter: string, value: -1 | 0 | 1, channel: string): Promise<void> {
  await db.prepare(`INSERT INTO votes (contribution, voter, value, channel) VALUES (?, ?, ?, ?)
                    ON CONFLICT (contribution, voter) DO UPDATE SET value = excluded.value`)
    .bind(contribution, voter, value, channel).run();
}

export async function webTargets(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare("SELECT DISTINCT target FROM contributions WHERE channel = 'web' LIMIT 20000")
    .all<{ target: string }>();
  return results.map((r) => r.target);
}

export async function byAuthors(db: D1Database, pairs: [string, string][]): Promise<Contribution[]> {
  const out: Contribution[] = [];
  // D1 caps bound parameters per statement; ask in slices
  for (let i = 0; i < pairs.length; i += 40) {
    const slice = pairs.slice(i, i + 40);
    const where = slice.map(() => "(target = ? AND author = ?)").join(" OR ");
    const { results } = await db.prepare(`SELECT * FROM contributions WHERE channel = 'web' AND (${where}) ORDER BY day, rowid`)
      .bind(...slice.flat()).all<Contribution>();
    out.push(...results);
  }
  return out;
}

export async function queue(db: D1Database): Promise<Contribution[]> {
  const { results } = await db.prepare(`SELECT * FROM contributions WHERE status IN ('pending', 'held')
                                         ORDER BY day, rowid LIMIT 500`).all<Contribution>();
  return results;
}
