// The participation record's API (plan 9.1-9.4). The site reads and posts; the robot (worker/door, 9.7) will reach
// the same record through a service binding. A person is a principal at the edge of each request and a per-target key
// in the record, never a handle, a platform id or an address.
//
//   GET  /api/config                     Turnstile site key and limits
//   GET  /api/comments?target=<id>       visible contributions on a document ("<uid>") or an article ("<uid>:<k>")
//   GET  /api/counts?doc=<uid>           visible contributions per target of one document
//   POST /api/comments                   {target, body, principal, turnstile, parent?, sha?, doc_version?, confirm?}
//   POST /api/vote                       {id, value: 1 | -1 | 0, principal, turnstile}; the voter gets back their own
//                                        vote, and the tally only from MIN_SHOWN votes, like everyone else
//   POST /api/mine                       {principal}: one's own contributions, in any state
//   POST /api/withdraw                   {principal, id}
//   GET  /admin                          the moderator's page (admin.ts); it holds no secret, the token is typed in
//   GET  /admin/api/queue                pending and held (Authorization: Bearer ADMIN_TOKEN)
//   GET  /admin/api/visible              the latest visible contributions, to take one down
//   POST /admin/api/decide               {id, action: "approve" | "reject", reason, moderator}
//   POST /admin/api/item                 {target, body, context?, basis?, moderator}: an item a person approved
//                                        (shown at once; people vote on it and comment on it as replies)
//
// There is no export: visible comments are not archived anywhere else (the user's decision, 15 Dec 2026), so
// withdrawing and the retention purge really remove a text.

import { ADMIN_JS, adminPage, REJECT_REASONS } from "./admin";
import type { Env } from "./env";
import { allowedOrigin, json, preflight, sameSecret } from "./http";
import { authorKey, limitKey, secretKey, voterKey, webPrincipal, type Principal } from "./keys";
import * as store from "./store";
import TARGETS from "./targets.json";
import { warnings } from "./textcheck";
import { verifyTurnstile } from "./turnstile";

export const MAX_BODY = 2000;
const MAX_REQUEST = 16 * 1024;
const TARGET = /^[a-z0-9][a-z0-9-]{1,80}(?::[1-9][0-9]{0,3})?$/;
const DOC = /^[a-z0-9][a-z0-9-]{1,80}$/;
const SHA = /^[0-9a-f]{16}$/;
const ID = /^[0-9a-f]{16}$/;
const VERSION = /^[0-9]{1,4}(?:\.[0-9]{1,4}){0,3}$/;
const ARTICLES = TARGETS as Record<string, number>;

/** A document of the catalogue, or one of its articles (pipeline/worker_targets.py writes the list). */
export function realTarget(target: string): boolean {
  if (!TARGET.test(target)) return false;
  const [doc, k] = target.split(":");
  if (!Object.hasOwn(ARTICLES, doc)) return false;
  return k === undefined || Number(k) <= ARTICLES[doc];
}

/** The rate limit's unit: an IPv4 address, or the /64 network of an IPv6 address (one line gets a whole /64). */
export function network(address: string | null): string | null {
  if (!address || !address.includes(":")) return address;
  if (address.includes(".")) return address.slice(address.lastIndexOf(":") + 1); // IPv4-mapped
  const [head, tail] = address.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** Both limits for one request: the person's (network and principal) and the network's. Keys are daily HMACs. */
async function limited(env: Env, request: Request, p: Principal): Promise<boolean> {
  const net = network(request.headers.get("CF-Connecting-IP")) ?? "unknown";
  const day = store.today();
  const [person, whole] = await Promise.all([limitKey(env.LIMIT_SECRET, day, `${net}|${p}`), limitKey(env.LIMIT_SECRET, day, `net|${net}`)]);
  const [a, b] = await Promise.all([env.POST_LIMITER.limit({ key: person }), env.NET_LIMITER.limit({ key: whole })]);
  return !(a.success && b.success);
}

/** Hostnames the Turnstile answer may come from: those of the site's origins. */
const hostnames = (env: Env) =>
  env.ALLOWED_ORIGINS.split(",").map((o) => { try { return new URL(o.trim()).hostname; } catch { return ""; } }).filter(Boolean);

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

/** Turnstile, then the rate limits; both fail closed. */
async function gate(request: Request, env: Env, body: Body, p: Principal): Promise<string | null> {
  if (env.DEV_NO_TURNSTILE !== "true") {
    if (!env.TURNSTILE_SECRET) return "turnstile_unconfigured";
    if (!(await verifyTurnstile(env.TURNSTILE_SECRET, body.turnstile, hostnames(env)))) return "turnstile_failed";
  }
  return (await limited(env, request, p)) ? "rate_limited" : null;
}

async function postComment(request: Request, env: Env, origin: string): Promise<Response> {
  const b = await readBody(request);
  if (!b) return json({ error: "bad_request" }, 400, origin);
  const target = String(b.target ?? "");
  const text = typeof b.body === "string" ? b.body.trim() : "";
  const p = webPrincipal(b.principal);
  if (!realTarget(target) || !p) return json({ error: "bad_request" }, 400, origin);
  if (text.length < 2 || text.length > MAX_BODY) return json({ error: "length", max: MAX_BODY }, 400, origin);
  const sha = typeof b.sha === "string" && SHA.test(b.sha) ? b.sha : null;
  const version = typeof b.doc_version === "string" && VERSION.test(b.doc_version) ? b.doc_version : null;
  const parent = b.parent == null ? null : String(b.parent);
  if (parent !== null && !ID.test(parent)) return json({ error: "bad_request" }, 400, origin);
  // Before Turnstile, so the writer can decide without spending a challenge
  const found = warnings(text);
  if (found.length && b.confirm !== true) return json({ error: "confirm", warnings: found }, 422, origin);
  const refused = await gate(request, env, b, p);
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
  const refused = await gate(request, env, b, p);
  if (refused) return json({ error: refused }, refused === "rate_limited" ? 429 : 403, origin);
  const c = await store.getContribution(env.DB, id);
  if (!c || c.status !== "visible") return json({ error: "not_found" }, 404, origin);
  await store.vote(env.DB, id, await voterKey(await secretKey(env.AUTHOR_SECRET), id, p), value, "web");
  // A fresh key is free, so the voter must not learn more than anyone else: a tally under MIN_SHOWN would let
  // someone watch each new vote arrive
  const t = await store.tally(env.DB, id);
  return json({ id, mine: value, votes: t.n >= store.MIN_SHOWN ? t : null }, 200, origin);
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
  if (await limited(env, request, p)) return json({ error: "rate_limited" }, 429, origin);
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
  if (await limited(env, request, p)) return json({ error: "rate_limited" }, 429, origin);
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
  if (request.method === "GET" && path === "/admin/api/visible") return json({ items: await store.visibleRecent(env.DB) });
  if (request.method === "POST" && path === "/admin/api/decide") {
    const b = await readBody(request);
    const id = String(b?.id ?? "");
    const action = b?.action;
    const moderator = typeof b?.moderator === "string" ? b.moderator.trim().slice(0, 40) : "";
    const reason = typeof b?.reason === "string" ? b.reason.trim().slice(0, 200) : "";
    if (!ID.test(id) || (action !== "approve" && action !== "reject") || !moderator) return json({ error: "bad_request" }, 400);
    // one of the policy's reasons, so the writer sees it in their own words in «نظرهای من»
    if (action === "reject" && !REJECT_REASONS.includes(reason)) return json({ error: "reason_required" }, 400);
    const c = await store.getContribution(env.DB, id);
    if (!c || c.status === "withdrawn") return json({ error: "not_found" }, 404);
    await store.setStatus(env.DB, id, action === "approve" ? "visible" : "rejected", reason || null, moderator);
    return json({ id, status: action === "approve" ? "visible" : "rejected" });
  }
  if (request.method === "POST" && path === "/admin/api/item") {
    const b = await readBody(request);
    const text = (k: string, max: number) => (typeof b?.[k] === "string" ? (b[k] as string).trim() : "").slice(0, max);
    const target = String(b?.target ?? ""), body = typeof b?.body === "string" ? b.body.trim() : "";
    const moderator = text("moderator", 40);
    if (!realTarget(target) || body.length < 2 || body.length > 300 || !moderator) return json({ error: "bad_request" }, 400);
    const id = store.newId();
    await store.insertItem(env.DB, { id, target, body, context: text("context", 400) || null, basis: text("basis", 200) || null, actor: moderator });
    return json({ id, status: "visible" }, 201);
  }
  return json({ error: "not_found" }, 404);
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  // https only: a token typed on an http:// address would travel in clear. `wrangler dev` presents requests under the
  // route's host name, so local development turns this off in .dev.vars (HTTPS_ONLY=false)
  if (url.protocol === "http:" && env.HTTPS_ONLY !== "false") {
    url.protocol = "https:";
    return Response.redirect(url.toString(), 301);
  }
  const path = url.pathname;
  if (path.startsWith("/admin/api/")) return admin(request, env, path);
  if (request.method === "GET" && (path === "/admin" || path === "/admin/")) return adminPage();
  if (request.method === "GET" && path === "/admin/app.js") return adminPage(ADMIN_JS);
  const origin = allowedOrigin(request, env.ALLOWED_ORIGINS);
  if (request.method === "OPTIONS") return preflight(origin);
  if (request.method === "GET") {
    // Public reads, cached briefly at the edge; the site's origin gets CORS
    if (path === "/api/config") return json({ turnstile: env.TURNSTILE_SITE_KEY || null, max: MAX_BODY }, 200, origin, "public, max-age=300");
    if (path === "/api/comments") {
      const target = url.searchParams.get("target") ?? "";
      if (!realTarget(target)) return json({ error: "bad_request" }, 400, origin);
      return json({ target, items: await store.visibleFor(env.DB, target) }, 200, origin, "public, max-age=30");
    }
    if (path === "/api/counts") {
      const doc = url.searchParams.get("doc") ?? "";
      if (!DOC.test(doc)) return json({ error: "bad_request" }, 400, origin);
      return json({ doc, counts: await store.countsFor(env.DB, doc) }, 200, origin, "public, max-age=30");
    }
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
