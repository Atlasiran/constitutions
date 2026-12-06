// Cloudflare Turnstile, the pattern in normalcy (src/index.ts, verifyTurnstile). The visitor's address is not sent:
// Turnstile works without it, and it would be one more place an address goes.

export async function verifyTurnstile(secret: string, token: unknown): Promise<boolean> {
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const out = (await res.json()) as { success?: boolean };
    return out.success === true;
  } catch {
    return false;
  }
}
