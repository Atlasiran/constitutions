// Keys that stand in for people, so the record never holds a platform id, a handle or an address.
// Copied from the author's participation prototype (edge/src/keys.ts, commit cbec931); the HMAC construction and the
// principal and author keys are unchanged, so the same secrets give the same keys (test/golden-keys.json).
//
// Two steps, two secrets:
//   1. A principal stands for a person. The robot (worker/door, 9.7) makes it from a platform id under DOOR_SECRET; a
//      browser makes it as the SHA-256 of a secret it keeps (web principal). A principal is never stored.
//   2. Every key the record holds is made from the principal with AUTHOR_SECRET. An author key differs per target: one
//      person's comments on one article share a key; across articles nothing links them. A voter key differs per item.

const encoder = new TextEncoder();
const imported = new Map<string, Promise<CryptoKey>>();

/** A person as the record sees them: never a platform id, and never stored. */
export type Principal = string & { readonly __principal: unique symbol };

/** AUTHOR_SECRET, DOOR_SECRET or LIMIT_SECRET: 64 hex characters or more. */
export function secretKey(hex: string, name = "AUTHOR_SECRET"): Promise<CryptoKey> {
  const value = (hex || "").trim();
  if (!/^[0-9a-fA-F]{64,}$/.test(value) || value.length % 2) {
    throw new Error(`${name} is not a secret of 64+ hex characters`);
  }
  let key = imported.get(value);
  if (!key) {
    const bytes = new Uint8Array(value.match(/../g)!.map((b) => parseInt(b, 16)));
    key = crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    imported.set(value, key);
  }
  return key;
}

async function mac(secret: CryptoKey, message: string): Promise<string> {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", secret, encoder.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

export type Platform = "telegram" | "x" | "instagram" | "demo";

/** The door's step: a platform's id becomes a principal under DOOR_SECRET. */
export async function principal(door: CryptoKey, platform: Platform, userId: number | string): Promise<Principal> {
  return (await mac(door, `${platform}:${userId}`)) as Principal;
}

/** A browser's principal: the SHA-256 (hex) of a secret only the browser holds, in a namespace of its own. */
export function webPrincipal(hash: unknown): Principal | null {
  return typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) ? (`web:${hash}` as Principal) : null;
}

/** One key per person per target ("<uid>" or "<uid>:<k>"); the copied construction with the topic as the target. */
export async function authorKey(secret: CryptoKey, target: string, p: Principal): Promise<string> {
  return (await mac(secret, `author:${target}:${p}`)).slice(0, 12);
}

/** One vote per person per contribution, and nothing that links one person's votes on two contributions. */
export async function voterKey(secret: CryptoKey, contribution: string, p: Principal): Promise<string> {
  return (await mac(secret, `vote:${contribution}:${p}`)).slice(0, 16);
}

/**
 * The rate limiter's key for a visitor: an HMAC of their address and the UTC day under LIMIT_SECRET, so the key
 * changes every day and the address is never kept. Without a valid secret every visitor shares one bucket.
 */
export async function limitKey(limitHex: string | undefined, day: string, address: string | null): Promise<string> {
  let limit: CryptoKey;
  try {
    limit = await secretKey(limitHex ?? "", "LIMIT_SECRET");
  } catch {
    return "no-limit-secret";
  }
  return (await mac(limit, `limit:${day}:${address ?? "unknown"}`)).slice(0, 16);
}
