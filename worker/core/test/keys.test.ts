import { expect, it, describe } from "vitest";
import golden from "./golden-keys.json";
import * as keys from "../src/keys";

describe("golden keys (same construction as the prototype)", () => {
  for (const c of golden.cases as any[]) {
    it(`${c.fn}(${c.args.join(", ").slice(0, 40)})`, async () => {
      const got = c.fn === "principal"
        ? await keys.principal(await keys.secretKey(c.door_secret, "DOOR_SECRET"), c.args[0], c.args[1])
        : await keys.authorKey(await keys.secretKey(c.secret), c.args[0], c.args[1]);
      expect(got).toBe(c.key);
    });
  }
});

const author = () => keys.secretKey("11".repeat(32));

it("a web principal is a hex SHA-256 in its own namespace, nothing else", () => {
  expect(keys.webPrincipal("a".repeat(64))).toBe(`web:${"a".repeat(64)}`);
  for (const bad of ["A".repeat(64), "a".repeat(63), "", null, 42, "web:" + "a".repeat(64)]) expect(keys.webPrincipal(bad)).toBeNull();
});

it("author keys differ by target and person; voter keys by contribution", async () => {
  const s = await author();
  const p = keys.webPrincipal("a".repeat(64))!, q = keys.webPrincipal("b".repeat(64))!;
  const a = await keys.authorKey(s, "naoruz-usi-2026:9", p);
  expect(a).toMatch(/^[0-9a-f]{12}$/);
  expect(a).toBe(await keys.authorKey(s, "naoruz-usi-2026:9", p));
  expect(a).not.toBe(await keys.authorKey(s, "naoruz-usi-2026:10", p));
  expect(a).not.toBe(await keys.authorKey(s, "naoruz-usi-2026:9", q));
  const v = await keys.voterKey(s, "0123456789abcdef", p);
  expect(v).toMatch(/^[0-9a-f]{16}$/);
  expect(v).not.toBe(await keys.voterKey(s, "fedcba9876543210", p));
});

it("the limiter's key is an HMAC of the address that changes every day", async () => {
  const secret = "33".repeat(32);
  const k = await keys.limitKey(secret, "2026-12-06", "203.0.113.7");
  expect(k).toMatch(/^[0-9a-f]{16}$/);
  expect(k).toBe(await keys.limitKey(secret, "2026-12-06", "203.0.113.7"));
  expect(k).not.toBe(await keys.limitKey(secret, "2026-12-07", "203.0.113.7"));
  expect(k).not.toBe(await keys.limitKey(secret, "2026-12-06", "203.0.113.8"));
  expect(await keys.limitKey(undefined, "2026-12-06", "203.0.113.7")).toBe("no-limit-secret");
});
