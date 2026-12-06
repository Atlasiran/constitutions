// The Worker's entry: only the default export, since the runtime takes every named export of this module for an
// entrypoint. The API is in api.ts.

import { handle } from "./api";
import type { Env } from "./env";
import { json } from "./http";
import { purge, screenQueue } from "./screening";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (e) {
      // No request detail in the error: it could carry a text or an address
      console.error("participation error", (e as Error)?.name ?? "error");
      return json({ error: "internal" }, 500);
    }
  },
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await screenQueue(env);
    await purge(env);
  },
} satisfies ExportedHandler<Env>;
