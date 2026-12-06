// The queue (plan 9.2), run by the cron trigger: every pending contribution is screened and moved on, with the reason
// kept in moderation_log. Then texts of rejected and withdrawn contributions are emptied after RETENTION_DAYS.
//
//   duplicate      the same words (normalised) already on the same target          → rejected
//   personal data  an email, a phone number, a handle, a link or look-alike letters → held for a moderator
//   otherwise      AUTO_PUBLISH = "true" → visible; else held for a moderator
//
// Honorifics and Latin names are not held: comments on constitutions name public figures and treaties.
// The normalcy Gate 2 check (a model reading the text against the benchmark) comes in when its `constitutions` key is
// enabled; until then nothing here calls a model.

import type { Env } from "./env";
import { screenText } from "./screen";
import { setStatus, today, type Contribution } from "./store";
import { normalise } from "./textcheck";

const HOLD = new Set(["email", "phone", "handle", "link", "homoglyph"]);

export async function screenQueue(env: Env, limit = 200): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const { results } = await env.DB.prepare("SELECT * FROM contributions WHERE status = 'pending' ORDER BY day, rowid LIMIT ?")
    .bind(limit).all<Contribution>();
  for (const c of results) {
    const [status, reason] = await decide(env, c);
    await setStatus(env.DB, c.id, status, reason, "screen");
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

async function decide(env: Env, c: Contribution): Promise<["visible" | "held" | "rejected", string]> {
  const mine = normalise(c.body);
  const { results } = await env.DB.prepare(`SELECT body FROM contributions WHERE target = ? AND id != ?
                                            AND status IN ('visible', 'held') LIMIT 1000`)
    .bind(c.target, c.id).all<{ body: string }>();
  if (mine && results.some((r) => normalise(r.body) === mine)) return ["rejected", "duplicate"];
  const kinds = [...new Set(screenText(c.body).findings.map((f) => f.split(":")[0]))].filter((k) => HOLD.has(k));
  if (kinds.length) return ["held", `personal-data: ${kinds.sort().join(", ")}`];
  return env.AUTO_PUBLISH === "true" ? ["visible", "screened"] : ["held", "awaiting-moderator"];
}

export async function purge(env: Env): Promise<number> {
  const days = Math.max(1, Number(env.RETENTION_DAYS) || 30);
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(`SELECT id FROM contributions WHERE status IN ('rejected', 'withdrawn')
                                            AND day < ? AND body != ''`).bind(cutoff).all<{ id: string }>();
  for (const { id } of results) {
    await env.DB.batch([
      env.DB.prepare("UPDATE contributions SET body = '', proposed = NULL, reason = NULL, evidence = NULL WHERE id = ?").bind(id),
      env.DB.prepare("INSERT INTO moderation_log (contribution, action, rule, actor, day) VALUES (?, 'purged', ?, 'screen', ?)")
        .bind(id, `retention ${days} days`, today()),
    ]);
  }
  return results.length;
}
