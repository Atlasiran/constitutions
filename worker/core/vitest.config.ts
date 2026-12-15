// The tests run inside the Workers runtime (workerd, through Miniflare) against a local D1 with the migrations
// applied. Nothing reaches Cloudflare: remote bindings are off and Turnstile's check is faked in each test.
// Pattern from the author's participation prototype (edge/vitest.config.ts, commit cbec931).
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        remoteBindings: false,
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            AUTHOR_SECRET: "22".repeat(32),
            LIMIT_SECRET: "33".repeat(32),
            TURNSTILE_SECRET: "test-turnstile-secret",
            TURNSTILE_SITE_KEY: "test-site-key",
            ADMIN_TOKEN: "test-admin-token",
            ALLOWED_ORIGINS: "https://atlasiran.org",
            AUTO_PUBLISH: "false",
            RETENTION_DAYS: "30",
            // Keep tests hermetic even when a developer has a local .dev.vars for `npm run dev`.
            DEV_NO_TURNSTILE: "false",
            HTTPS_ONLY: "true",
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/setup.ts"] },
  };
});
