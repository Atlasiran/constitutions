import { env as baseEnv } from "cloudflare:workers";
import { vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";

export const ORIGIN = "https://atlasiran.org";
export const IP = "203.0.113.7";

/** A fake rate limiter: allows `limit` calls per key, and remembers the keys it saw. */
export function limiter(limit = 1000) {
  const seen = new Map<string, number>();
  return {
    seen,
    async limit({ key }: { key: string }) {
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return { success: n <= limit };
    },
  };
}

export function testEnv(overrides: Partial<Env> = {}): Env {
  return { ...(baseEnv as unknown as Env), POST_LIMITER: limiter(), NET_LIMITER: limiter(), ...overrides };
}

/** Turnstile's siteverify answers yes for "good" (solved on the site) and for "elsewhere" (solved on another
 * hostname), no for anything else; every other fetch fails. */
export function fakeTurnstile() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      const form = init?.body as FormData;
      if (form.get("remoteip") !== null) throw new Error("the address must not be sent to Turnstile");
      const token = form.get("response");
      return new Response(JSON.stringify({ success: token === "good" || token === "elsewhere",
                                           hostname: token === "elsewhere" ? "evil.example" : "atlasiran.org" }));
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
}

export async function principalOf(secret: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function call(env: Env, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const init: RequestInit = { method, headers: { "CF-Connecting-IP": IP, ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  const res = await worker.fetch!(new Request(`https://api.example${path}`, init) as any, env);
  const text = await res.text();
  const isJson = (res.headers.get("Content-Type") ?? "").includes("json");
  return { status: res.status, headers: res.headers, json: text && isJson ? JSON.parse(text) : null, text };
}

export const post = (env: Env, path: string, body: unknown, origin = ORIGIN) => call(env, "POST", path, body, { Origin: origin });
export const get = (env: Env, path: string) => call(env, "GET", path, undefined, { Origin: ORIGIN });
export const admin = (env: Env, method: string, path: string, body?: unknown, token = "test-admin-token") =>
  call(env, method, path, body, { Authorization: `Bearer ${token}` });

export async function screen(env: Env) {
  await worker.scheduled!({} as any, env);
}
