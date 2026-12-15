// Cloudflare Turnstile, the pattern in normalcy (src/index.ts, verifyTurnstile). The visitor's address is not sent:
// Turnstile works without it, and it would be one more place an address goes.

/** True only for a valid answer solved on one of `hostnames` (the site's), when given. */
export async function verifyTurnstile(secret: string, token: unknown, hostnames: string[] = []): Promise<boolean> {
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const out = (await res.json()) as { success?: boolean; hostname?: string };
    return out.success === true && (!hostnames.length || hostnames.includes(out.hostname ?? ""));
  } catch {
    return false;
  }
}
