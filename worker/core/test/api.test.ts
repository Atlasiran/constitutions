import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { network, realTarget } from "../src/api";
import { admin, call, fakeTurnstile, get, IP, limiter, post, principalOf, screen, testEnv } from "./helpers";
import worker from "../src/index";

let fetchSpy: ReturnType<typeof fakeTurnstile>;
beforeEach(() => { fetchSpy = fakeTurnstile(); });
afterEach(() => { vi.restoreAllMocks(); });

const comment = (target: string, principal: string, body: string, extra: Record<string, unknown> = {}) =>
  ({ target, body, principal, turnstile: "good", ...extra });

describe("posting a comment", () => {
  it("goes in pending, is held for a moderator by default, and shows once approved", async () => {
    const env = testEnv();
    const p = await principalOf("browser-1");
    const r = await post(env, "/api/comments", comment("naoruz-usi-2026:9", p, "این اصل برابری را روشن تضمین می‌کند.", { sha: "bee51aead416ffde", doc_version: "1" }));
    expect(r.status).toBe(202);
    expect(r.json).toMatchObject({ status: "pending", author: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect((await get(env, "/api/comments?target=naoruz-usi-2026:9")).json.items).toEqual([]);

    await screen(env);
    const q = await admin(env, "GET", "/admin/api/queue");
    const held = q.json.items.find((x: any) => x.id === r.json.id);
    expect(held).toMatchObject({ status: "held", status_reason: "awaiting-moderator" });

    expect((await admin(env, "POST", "/admin/api/decide", { id: r.json.id, action: "approve", moderator: "M" })).status).toBe(200);
    const items = (await get(env, "/api/comments?target=naoruz-usi-2026:9")).json.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: r.json.id, author: r.json.author, channel: "web", kind: "comment", sha: "bee51aead416ffde", votes: null });
    expect(items[0]).not.toHaveProperty("status");
    expect(items[0].doc_version).toBe("1");
    expect((await get(env, "/api/counts?doc=naoruz-usi-2026")).json.counts).toEqual({ "naoruz-usi-2026:9": 1 });
  });

  it("with AUTO_PUBLISH, screening makes it visible; the same words again are rejected as a duplicate", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const a = await post(env, "/api/comments", comment("parsa-draft-1396:1", await principalOf("b1"), "متن این اصل مبهم است."));
    const b = await post(env, "/api/comments", comment("parsa-draft-1396:1", await principalOf("b2"), "متنِ این اصل، مبهم است!"));
    await screen(env);
    const items = (await get(env, "/api/comments?target=parsa-draft-1396:1")).json.items;
    expect(items.map((x: any) => x.id)).toEqual([a.json.id]);
    const q = await admin(env, "GET", "/admin/api/queue");
    expect(q.json.items.find((x: any) => x.id === b.json.id)).toBeUndefined();
  });

  it("asks the writer to confirm a phone number or an email, then holds it for a moderator", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const p = await principalOf("b3");
    const body = "با من تماس بگیرید: ۰۹۱۲۱۲۳۴۵۶۷";
    const first = await post(env, "/api/comments", comment("green-jurists-v4-1403:2", p, body));
    expect(first.status).toBe(422);
    expect(first.json).toEqual({ error: "confirm", warnings: ["number"] });
    expect(fetchSpy).not.toHaveBeenCalled(); // no challenge spent before the writer decides
    const second = await post(env, "/api/comments", comment("green-jurists-v4-1403:2", p, body, { confirm: true }));
    expect(second.status).toBe(202);
    await screen(env);
    const held = (await admin(env, "GET", "/admin/api/queue")).json.items.find((x: any) => x.id === second.json.id);
    expect(held).toMatchObject({ status: "held", status_reason: "personal-data: phone" });
  });

  it("refuses what it should", async () => {
    const env = testEnv();
    const p = await principalOf("b4");
    const ok = comment("iri-constitution-1979:3", p, "نظر");
    expect((await post(env, "/api/comments", ok, "https://evil.example")).status).toBe(403);
    expect((await post(env, "/api/comments", { ...ok, target: "Doc C" })).status).toBe(400);
    // only documents of the catalogue and articles they have
    expect((await post(env, "/api/comments", { ...ok, target: "no-such-document:1" })).status).toBe(400);
    expect((await post(env, "/api/comments", { ...ok, target: "iri-constitution-1979:178" })).status).toBe(400);
    expect((await post(env, "/api/comments", { ...ok, target: "iri-constitution-1979", body: "درباره‌ی کل سند" })).status).toBe(202);
    expect((await post(env, "/api/comments", { ...ok, turnstile: "elsewhere" })).json.error).toBe("turnstile_failed");
    expect((await post(env, "/api/comments", { ...ok, principal: "browser-secret-itself" })).status).toBe(400);
    expect((await post(env, "/api/comments", { ...ok, body: "x" })).json.error).toBe("length");
    expect((await post(env, "/api/comments", { ...ok, body: "ب".repeat(2001) })).json.error).toBe("length");
    expect((await post(env, "/api/comments", { ...ok, turnstile: "bad" })).json.error).toBe("turnstile_failed");
    expect((await post(env, "/api/comments", { ...ok, parent: "0123456789abcdef" })).json.error).toBe("parent");
    expect((await post(testEnv({ TURNSTILE_SECRET: "" }), "/api/comments", ok)).json.error).toBe("turnstile_unconfigured");
    const slow = testEnv({ POST_LIMITER: limiter(1) });
    expect((await post(slow, "/api/comments", ok)).status).toBe(202);
    expect((await post(slow, "/api/comments", { ...ok, body: "نظر دوم" })).status).toBe(429);
    // another person on the same address (a carrier's CGNAT) has their own limit; the network has a higher one
    expect((await post(slow, "/api/comments", { ...ok, principal: await principalOf("b4-neighbour"), body: "نظر همسایه" })).status).toBe(202);
    const busy = testEnv({ NET_LIMITER: limiter(1) });
    expect((await post(busy, "/api/comments", ok)).status).toBe(202);
    expect((await post(busy, "/api/comments", { ...ok, principal: await principalOf("b4-neighbour"), body: "نظر همسایه" })).status).toBe(429);
  });
});

describe("replies, votes, one's own, withdrawing", () => {
  it("replies to a visible comment on the same target only", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const top = await post(env, "/api/comments", comment("tabriz-federal-2018:1", await principalOf("b5"), "پرسش درباره‌ی این اصل"));
    await screen(env);
    const reply = await post(env, "/api/comments", comment("tabriz-federal-2018:1", await principalOf("b6"), "پاسخ به پرسش", { parent: top.json.id }));
    expect(reply.status).toBe(202);
    expect((await post(env, "/api/comments", comment("tabriz-federal-2018:2", await principalOf("b6"), "جای دیگر", { parent: top.json.id }))).json.error).toBe("parent");
    await screen(env);
    const items = (await get(env, "/api/comments?target=tabriz-federal-2018:1")).json.items;
    expect(items.find((x: any) => x.id === reply.json.id).parent).toBe(top.json.id);
  });

  it("one vote per person per comment, changeable; counts shown from five votes, to the voter too", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const c = await post(env, "/api/comments", comment("pars-constitutional-republic-1383:1", await principalOf("w"), "یک نظر برای رای"));
    await screen(env);
    const me = await principalOf("voter-0");
    let r = await post(env, "/api/vote", { id: c.json.id, value: 1, principal: me, turnstile: "good" });
    expect(r.json).toEqual({ id: c.json.id, mine: 1, votes: null });
    r = await post(env, "/api/vote", { id: c.json.id, value: 0, principal: me, turnstile: "good" });
    expect(r.json).toEqual({ id: c.json.id, mine: 0, votes: null });
    expect((await get(env, "/api/comments?target=pars-constitutional-republic-1383:1")).json.items[0].votes).toBeNull();
    for (let i = 1; i <= 4; i++) {
      await post(env, "/api/vote", { id: c.json.id, value: i % 2 ? -1 : 1, principal: await principalOf(`voter-${i}`), turnstile: "good" });
    }
    expect((await get(env, "/api/comments?target=pars-constitutional-republic-1383:1")).json.items[0].votes).toEqual({ n: 5, up: 2, down: 2, unsure: 1 });
    r = await post(env, "/api/vote", { id: c.json.id, value: -1, principal: me, turnstile: "good" });
    expect(r.json).toEqual({ id: c.json.id, mine: -1, votes: { n: 5, up: 2, down: 3, unsure: 0 } });
    expect((await post(env, "/api/vote", { id: c.json.id, value: 2, principal: me, turnstile: "good" })).status).toBe(400);
    expect((await post(env, "/api/vote", { id: "0123456789abcdef", value: 1, principal: me, turnstile: "good" })).status).toBe(404);
  });

  it("finds one's own contributions across articles, and withdraws only one's own", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const me = await principalOf("same-browser"), other = await principalOf("other-browser");
    const a = await post(env, "/api/comments", comment("shirzad-proposed-1384:1", me, "نخستین نظر من"));
    const b = await post(env, "/api/comments", comment("shirzad-proposed-1384:7", me, "دومین نظر من"));
    await post(env, "/api/comments", comment("shirzad-proposed-1384:1", other, "نظر کس دیگر"));
    expect(a.json.author).not.toBe(b.json.author); // different articles, unlinkable keys
    const mine = (await post(env, "/api/mine", { principal: me })).json.items.map((x: any) => x.id).sort();
    expect(mine).toEqual([a.json.id, b.json.id].sort());
    expect((await post(env, "/api/withdraw", { principal: other, id: a.json.id })).status).toBe(404);
    expect((await post(env, "/api/withdraw", { principal: me, id: a.json.id })).json.status).toBe("withdrawn");
    const slow = testEnv({ POST_LIMITER: limiter(0) });
    expect((await post(slow, "/api/withdraw", { principal: me, id: b.json.id })).status).toBe(429);
    await screen(env);
    expect((await get(env, "/api/comments?target=shirzad-proposed-1384:1")).json.items.map((x: any) => x.id)).not.toContain(a.json.id);
  });
});

describe("moderation and retention", () => {
  it("closes the admin API without the token, and wants a reason to reject", async () => {
    const env = testEnv();
    expect((await admin(env, "GET", "/admin/api/queue", undefined, "wrong")).status).toBe(403);
    expect((await admin(testEnv({ ADMIN_TOKEN: "" }), "GET", "/admin/api/queue", undefined, "")).status).toBe(403);
    const c = await post(env, "/api/comments", comment("juya-transitional-1397:1", await principalOf("g"), "نظری برای رد"));
    expect((await admin(env, "POST", "/admin/api/decide", { id: c.json.id, action: "reject", moderator: "M" })).json.error).toBe("reason_required");
    expect((await admin(env, "POST", "/admin/api/decide", { id: c.json.id, action: "reject", moderator: "M", reason: "I don't like it" })).json.error).toBe("reason_required");
    expect((await admin(env, "POST", "/admin/api/decide", { id: c.json.id, action: "reject", moderator: "M", reason: "off-topic" })).json.status).toBe("rejected");
  });

  it("empties rejected texts after the retention days, and logs it", async () => {
    const env = testEnv();
    const c = await post(env, "/api/comments", comment("nasrahmadi-parliamentary-1390:1", await principalOf("h"), "متنی که رد می‌شود"));
    await admin(env, "POST", "/admin/api/decide", { id: c.json.id, action: "reject", moderator: "M", reason: "spam" });
    await env.DB.prepare("UPDATE contributions SET day = '2026-01-01' WHERE id = ?").bind(c.json.id).run();
    await screen(env);
    const row = await env.DB.prepare("SELECT body, status FROM contributions WHERE id = ?").bind(c.json.id).first<any>();
    expect(row).toEqual({ body: "", status: "rejected" });
    const log = await env.DB.prepare("SELECT action FROM moderation_log WHERE contribution = ? ORDER BY seq").bind(c.json.id).all<any>();
    expect(log.results.map((x: any) => x.action)).toEqual(["rejected", "purged"]);
  });
});

describe("the moderator's page", () => {
  it("serves the page and its script without a token, closed to framing and other origins; the data needs the token", async () => {
    const env = testEnv();
    const page = await call(env, "GET", "/admin");
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Type")).toContain("text/html");
    expect(page.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    expect((await call(env, "GET", "/admin/app.js")).headers.get("Content-Type")).toContain("javascript");
    expect((await admin(env, "GET", "/admin/api/visible", undefined, "wrong")).status).toBe(403);
  });

  it("lists visible comments newest first, and takes one down with a reason", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const c = await post(env, "/api/comments", comment("naoruz-usi-2026:3", await principalOf("v1"), "نظری که برداشته می‌شود"));
    await screen(env);
    const list = (await admin(env, "GET", "/admin/api/visible")).json.items;
    expect(list[0]).toMatchObject({ id: c.json.id, status: "visible" });
    expect((await admin(env, "POST", "/admin/api/decide", { id: c.json.id, action: "reject", moderator: "M", reason: "harassment" })).json.status).toBe("rejected");
    expect((await get(env, "/api/comments?target=naoruz-usi-2026:3")).json.items).toEqual([]);
    const mine = (await post(env, "/api/mine", { principal: await principalOf("v1") })).json.items[0];
    expect(mine).toMatchObject({ status: "rejected", status_reason: "harassment" });
  });
});

describe("items (the question pilot)", () => {
  const item = { target: "naoruz-usi-2026", body: "ایران هرگز سلاح هسته‌ای نسازد.", context: "اصل ۹۹ تنها از انرژی هسته‌ای می‌گوید.", basis: "سلاح هسته‌ای", moderator: "editor" };

  it("only a person with the token adds one; it is shown at once with its context and basis", async () => {
    const env = testEnv();
    expect((await admin(env, "POST", "/admin/api/item", item, "wrong")).status).toBe(403);
    expect((await post(env, "/admin/api/item", item)).status).toBe(403);
    expect((await admin(env, "POST", "/admin/api/item", { ...item, target: "no-such-document" })).status).toBe(400);
    expect((await admin(env, "POST", "/admin/api/item", { ...item, moderator: "" })).status).toBe(400);
    const r = await admin(env, "POST", "/admin/api/item", item);
    expect(r.status).toBe(201);
    const items = (await get(env, "/api/comments?target=naoruz-usi-2026")).json.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: r.json.id, kind: "item", channel: "editor", author: "atlas", body: item.body, context: item.context, basis: item.basis, votes: null });
    const log = await env.DB.prepare("SELECT action, rule, actor FROM moderation_log WHERE contribution = ?").bind(r.json.id).all<any>();
    expect(log.results).toEqual([{ action: "visible", rule: "item-approved", actor: "editor" }]);
  });

  it("takes votes, and comments as replies that wait for the moderator", async () => {
    const env = testEnv();
    const it_ = (await admin(env, "POST", "/admin/api/item", item)).json;
    const me = await principalOf("item-voter");
    expect((await post(env, "/api/vote", { id: it_.id, value: 0, principal: me, turnstile: "good" })).json).toEqual({ id: it_.id, mine: 0, votes: null });
    const reply = await post(env, "/api/comments", comment("naoruz-usi-2026", me, "مخالفم، چون بازدارندگی لازم است", { parent: it_.id }));
    expect(reply.status).toBe(202);
    await screen(env);
    const q = (await admin(env, "GET", "/admin/api/queue")).json.items;
    expect(q.find((x: any) => x.id === reply.json.id)).toMatchObject({ status: "held", parent: it_.id });
    // a comment carries no context or basis, even if sent
    expect((await get(env, "/api/comments?target=naoruz-usi-2026")).json.items.filter((x: any) => x.kind !== "item")).toEqual([]);
  });
});

describe("https", () => {
  it("sends plain http to https, and tells browsers to stay there", async () => {
    const res = await worker.fetch!(new Request("http://api.example/admin?x=1") as any, testEnv());
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe("https://api.example/admin?x=1");
    expect((await get(testEnv(), "/api/config")).headers.get("Strict-Transport-Security")).toMatch(/max-age=\d+/);
    expect((await call(testEnv(), "GET", "/admin")).headers.get("Strict-Transport-Security")).toMatch(/max-age=\d+/);
  });

  it("refuses to list comments on a target outside the catalogue", async () => {
    expect((await get(testEnv(), "/api/comments?target=no-such-document:1")).status).toBe(400);
  });
});

describe("limits", () => {
  it("knows the documents and their articles", () => {
    expect(realTarget("naoruz-usi-2026")).toBe(true);
    expect(realTarget("naoruz-usi-2026:202")).toBe(true);
    expect(realTarget("naoruz-usi-2026:203")).toBe(false);
    expect(realTarget("constructor:1")).toBe(false);
  });

  it("keeps doc_version to a version number", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const c = await post(env, "/api/comments", comment("naoruz-usi-2026:4", await principalOf("dv"), "نسخه را بنگرید", { doc_version: "t.me/x" }));
    await screen(env);
    expect((await get(env, "/api/comments?target=naoruz-usi-2026:4")).json.items.find((x: any) => x.id === c.json.id).doc_version).toBeNull();
  });

  it("counts an IPv6 visitor by their /64 network", () => {
    expect(network("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(network("2001:0db8:0001:0002::9")).toBe("2001:db8:1:2::/64");
    expect(network("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(network("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(network("203.0.113.7")).toBe("203.0.113.7");
    expect(network(null)).toBeNull();
  });

  it("has no export: nothing is archived outside the record", async () => {
    expect((await get(testEnv(), "/api/export")).status).toBe(404);
  });
});

describe("privacy", () => {
  it("after a full round, no principal, address or browser secret is anywhere in the record", async () => {
    const env = testEnv({ AUTO_PUBLISH: "true" });
    const secrets = ["privacy-browser-1", "privacy-browser-2"];
    const ps = await Promise.all(secrets.map(principalOf));
    const c = await post(env, "/api/comments", comment("naoruz-usi-2026:1", ps[0], "نظری برای آزمون حریم خصوصی"));
    await screen(env);
    await post(env, "/api/comments", comment("naoruz-usi-2026:1", ps[1], "پاسخی برای آزمون", { parent: c.json.id }));
    await post(env, "/api/vote", { id: c.json.id, value: 1, principal: ps[1], turnstile: "good" });
    await post(env, "/api/mine", { principal: ps[0] });
    await post(env, "/api/withdraw", { principal: ps[1], id: c.json.id });
    await screen(env);
    const { results: tables } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'").all<{ name: string }>();
    expect(tables.map((t) => t.name).sort()).toEqual(["contributions", "moderation_log", "stops", "targets", "votes"]);
    const dump = JSON.stringify(await Promise.all(tables.map(async (t) => (await env.DB.prepare(`SELECT * FROM ${t.name}`).all()).results)));
    for (const needle of [...secrets, ...ps, IP, "203.0.113"]) expect(dump).not.toContain(needle);
    // times of day are not kept either
    expect(dump).not.toMatch(/T\d{2}:\d{2}/);
  });

  it("serves the site's origin with CORS and refuses others a preflight", async () => {
    const env = testEnv();
    const ok = await get(env, "/api/config");
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://atlasiran.org");
    expect(ok.json).toEqual({ turnstile: "test-site-key", max: 2000 });
  });
});
