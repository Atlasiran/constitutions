// The participation record's API (plan 9.1-9.4). The site reads and posts; the robot (worker/door, 9.7) will reach
// the same record through a service binding. A person is a principal at the edge of each request and a per-target key
// in the record, never a handle, a platform id or an address.
//
//   GET  /api/config                     Turnstile site key and limits
//   GET  /api/comments?target=<id>       visible contributions on a document ("<uid>") or an article ("<uid>:<k>")
//   GET  /api/counts?doc=<uid>           visible contributions per target of one document
//   GET  /api/export                     every visible contribution (the daily archive, 9.4)
//   POST /api/comments                   {target, body, principal, turnstile, parent?, sha?, doc_version?, confirm?}
//   POST /api/vote                       {id, value: 1 | -1 | 0, principal, turnstile}; the tally goes back to the voter
//   POST /api/mine                       {principal}: one's own contributions, in any state
//   POST /api/withdraw                   {principal, id}
//   GET  /admin/api/queue                pending and held (Authorization: Bearer ADMIN_TOKEN)
//   POST /admin/api/decide               {id, action: "approve" | "reject", reason, moderator}

import type { Env } from "./env";
import { allowedOrigin, json, preflight, sameSecret } from "./http";
import { authorKey, limitKey, secretKey, voterKey, webPrincipal, type Principal } from "./keys";
import * as store from "./store";
import { warnings } from "./textcheck";
import { verifyTurnstile } from "./turnstile";

export const MAX_BODY = 2000;
const MAX_REQUEST = 16 * 1024;
const TARGET = /^[a-z0-9][a-z0-9-]{1,80}(?::[1-9][0-9]{0,3})?$/;
const DOC = /^[a-z0-9][a-z0-9-]{1,80}$/;
const SHA = /^[0-9a-f]{16}$/;
const ID = /^[0-9a-f]{16}$/;

type Body = Record<string, unknown>;

async function readBody(request: Request): Promise<Body | null> {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_REQUEST) return null;
  const text = await request.text();
  if (text.length > MAX_REQUEST) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Body : null;
  } catch {
    return null;
  }
}

/** Turnstile, then the rate limit; both fail closed. */
async function gate(request: Request, env: Env, body: Body): Promise<string | null> {
  if (env.DEV_NO_TURNSTILE !== "true") {
    if (!env.TURNSTILE_SECRET) return "turnstile_unconfigured";
    if (!(await verifyTurnstile(env.TURNSTILE_SECRET, body.turnstile))) return "turnstile_failed";
  }
  const key = await limitKey(env.LIMIT_SECRET, store.today(), request.headers.get("CF-Connecting-IP"));
  const { success } = await env.POST_LIMITER.limit({ key });
  return success ? null : "rate_limited";
}

async function postComment(request: Request, env: Env, origin: string): Promise<Response> {
  const b = await readBody(request);
  if (!b) return json({ error: "bad_request" }, 400, origin);
  const target = String(b.target ?? "");
  const text = typeof b.body === "string" ? b.body.trim() : "";
  const p = webPrincipal(b.principal);
  if (!TARGET.test(target) || !p) return json({ error: "bad_request" }, 400, origin);
  if (text.length < 2 || text.length > MAX_BODY) return json({ error: "length", max: MAX_BODY }, 400, origin);
  const sha = typeof b.sha === "string" && SHA.test(b.sha) ? b.sha : null;
  const version = typeof b.doc_version === "string" ? b.doc_version.slice(0, 20) : null;
  const parent = b.parent == null ? null : String(b.parent);
  if (parent !== null && !ID.test(parent)) return json({ error: "bad_request" }, 400, origin);
  // Before Turnstile, so the writer can decide without spending a challenge
  const found = warnings(text);
  if (found.length && b.confirm !== true) return json({ error: "confirm", warnings: found }, 422, origin);
  const refused = await gate(request, env, b);
  if (refused) return json({ error: refused }, refused === "rate_limited" ? 429 : 403, origin);
  if (parent) {
    const up = await store.getContribution(env.DB, parent);
    if (!up || up.status !== "visible" || up.target !== target) return json({ error: "parent" }, 400, origin);
  }
  const author = await authorKey(await secretKey(env.AUTHOR_SECRET), target, p);
  const id = store.newId();
  await store.insertContribution(env.DB, { id, target, kind: "comment", channel: "web", author, parent, body: text, doc_version: version, sha });
  return json({ id, author, status: "pending" }, 202, origin);
}

async function postVote(request: Request, env: Env, origin: string): Promise<Response> {
  const b = await readBody(request);
  const p = webPrincipal(b?.principal);
  const id = String(b?.id ?? "");
  const value = b?.value;
  if (!b || !p || !ID.test(id) || (value !== 1 && value !== -1 && value !== 0)) return json({ error: "bad_request" }, 400, origin);
  const refused = await gate(request, env, b);
  if (refused) return json({ error: refused }, refused === "rate_limited" ? 429 : 403, origin);
  const c = await store.getContribution(env.DB, id);
  if (!c || c.status !== "visible") return json({ error: "not_found" }, 404, origin);
  await store.vote(env.DB, id, await voterKey(await secretKey(env.AUTHOR_SECRET), id, p), value, "web");
  return json({ id, votes: await store.tally(env.DB, id) }, 200, origin);
}

/** One's own contributions: the browser's principal gives its key on every target the web has written on. */
async function mine(env: Env, p: Principal): Promise<store.Contribution[]> {
  const secret = await secretKey(env.AUTHOR_SECRET);
  const targets = await store.webTargets(env.DB);
  const pairs = await Promise.all(targets.map(async (t) => [t, await authorKey(secret, t, p)] as [string, string]));
  return store.byAuthors(env.DB, pairs);
}

async function postMine(request: Request, env: Env, origin: string): Promise<Response> {
  const b = await readBody(request);
  const p = webPrincipal(b?.principal);
  if (!p) return json({ error: "bad_request" }, 400, origin);
  const key = await limitKey(env.LIMIT_SECRET, store.today(), request.headers.get("CF-Connecting-IP"));
  if (!(await env.POST_LIMITER.limit({ key })).success) return json({ error: "rate_limited" }, 429, origin);
  const items = (await mine(env, p)).map((c) => ({
    id: c.id, target: c.target, parent: c.parent, body: c.body, day: c.day, status: c.status, status_reason: c.status_reason, author: c.author,
  }));
  return json({ items }, 200, origin);
}

async function postWithdraw(request: Request, env: Env, origin: string): Promise<Response> {
  const b = await readBody(request);
  const p = webPrincipal(b?.principal);
  const id = String(b?.id ?? "");
  if (!p || !ID.test(id)) return json({ error: "bad_request" }, 400, origin);
  const c = await store.getContribution(env.DB, id);
  if (!c || c.channel !== "web" || c.author !== await authorKey(await secretKey(env.AUTHOR_SECRET), c.target, p)) {
    return json({ error: "not_found" }, 404, origin);
  }
  if (c.status !== "withdrawn") await store.setStatus(env.DB, id, "withdrawn", null, "author");
  return json({ id, status: "withdrawn" }, 200, origin);
}

async function admin(request: Request, env: Env, path: string): Promise<Response> {
  const given = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!env.ADMIN_TOKEN || !given || !(await sameSecret(given, env.ADMIN_TOKEN))) return json({ error: "forbidden" }, 403);
  if (request.method === "GET" && path === "/admin/api/queue") return json({ items: await store.queue(env.DB) });
  if (request.method === "POST" && path === "/admin/api/decide") {
    const b = await readBody(request);
    const id = String(b?.id ?? "");
    const action = b?.action;
    const moderator = typeof b?.moderator === "string" ? b.moderator.trim().slice(0, 40) : "";
    const reason = typeof b?.reason === "string" ? b.reason.trim().slice(0, 200) : "";
    if (!ID.test(id) || (action !== "approve" && action !== "reject") || !moderator) return json({ error: "bad_request" }, 400);
    if (action === "reject" && !reason) return json({ error: "reason_required" }, 400);
    const c = await store.getContribution(env.DB, id);
    if (!c || c.status === "withdrawn") return json({ error: "not_found" }, 404);
    await store.setStatus(env.DB, id, action === "approve" ? "visible" : "rejected", reason || null, moderator);
    return json({ id, status: action === "approve" ? "visible" : "rejected" });
  }
  return json({ error: "not_found" }, 404);
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path.startsWith("/admin/api/")) return admin(request, env, path);
  const origin = allowedOrigin(request, env.ALLOWED_ORIGINS);
  if (request.method === "OPTIONS") return preflight(origin);
  if (request.method === "GET") {
    // Public reads, cached briefly at the edge; the site's origin gets CORS
    if (path === "/api/config") return json({ turnstile: env.TURNSTILE_SITE_KEY || null, max: MAX_BODY }, 200, origin, "public, max-age=300");
    if (path === "/api/comments") {
      const target = url.searchParams.get("target") ?? "";
      if (!TARGET.test(target)) return json({ error: "bad_request" }, 400, origin);
      return json({ target, items: await store.visibleFor(env.DB, target) }, 200, origin, "public, max-age=30");
    }
    if (path === "/api/counts") {
      const doc = url.searchParams.get("doc") ?? "";
      if (!DOC.test(doc)) return json({ error: "bad_request" }, 400, origin);
      return json({ doc, counts: await store.countsFor(env.DB, doc) }, 200, origin, "public, max-age=30");
    }
    if (path === "/api/export") return json({ day: store.today(), items: await store.visibleAll(env.DB) }, 200, origin, "public, max-age=300");
    return json({ error: "not_found" }, 404, origin);
  }
  if (request.method === "POST") {
    // Posting only from the site
    if (!origin) return json({ error: "origin" }, 403);
    if (path === "/api/comments") return postComment(request, env, origin);
    if (path === "/api/vote") return postVote(request, env, origin);
    if (path === "/api/mine") return postMine(request, env, origin);
    if (path === "/api/withdraw") return postWithdraw(request, env, origin);
  }
  return json({ error: "not_found" }, 404, origin);
}
