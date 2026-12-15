export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  /** Per person: the network and the browser's principal. */
  POST_LIMITER: RateLimit;
  /** Per network, higher: one carrier address can hold many people. */
  NET_LIMITER: RateLimit;
  /** 64+ hex: author and voter keys. */
  AUTHOR_SECRET: string;
  /** 64+ hex: the rate limiter's daily key for an address. */
  LIMIT_SECRET: string;
  TURNSTILE_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  /** The moderator's bearer token for /admin/api/*. Without it the admin API is closed. */
  ADMIN_TOKEN?: string;
  /** Comma-separated origins allowed to post (the site). */
  ALLOWED_ORIGINS: string;
  /** "true": a comment that passes screening goes visible at once; otherwise a moderator approves each one. */
  AUTO_PUBLISH?: string;
  /** Rejected and withdrawn texts are emptied after this many days. */
  RETENTION_DAYS?: string;
  /** "false" only for local development: plain http is otherwise redirected to https. */
  HTTPS_ONLY?: string;
  /** "true" only for local development: posting without Turnstile. */
  DEV_NO_TURNSTILE?: string;
}
