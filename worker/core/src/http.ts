// JSON responses, CORS for the site's origins, and the security headers. sameSecret is copied from the author's
// participation prototype (edge/src/http.ts, commit cbec931).

const encoder = new TextEncoder();

/** Browsers that have been here once never use plain http again for this host. */
export const HSTS = "max-age=31536000";

/** Hash both sides first, so neither the comparison nor a length check says how much of a guess was right. */
export async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([given, expected].map((s) => crypto.subtle.digest("SHA-256", encoder.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

export function allowedOrigin(request: Request, allowed: string): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) return null;
  return allowed.split(",").map((s) => s.trim()).filter(Boolean).includes(origin) ? origin : null;
}

export function json(body: unknown, status = 200, origin: string | null = null, cache = "no-store"): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "Strict-Transport-Security": HSTS,
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function preflight(origin: string | null): Response {
  if (!origin) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
      "Strict-Transport-Security": HSTS,
    },
  });
}
