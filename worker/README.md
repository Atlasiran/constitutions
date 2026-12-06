# Participation workers (plan §12, Phases 9–10)

Built on Maz's design «هم‌نویس» (Hamnevis): every article is its own case file, with comments, amendments and votes.

| Worker | Holds | State |
|---|---|---|
| `core/` | the record on D1: targets, contributions, votes, moderation log; `AUTHOR_SECRET` | deployed 2026-12-06 at `https://api.atlasiran.org`; comments are not on the site yet (9.5) |
| `door/` | the robot on Telegram, X and Instagram; `DOOR_SECRET` | not started (9.7–9.8) |

**What the record never holds:** a handle, a platform id, a link to a post, an address, a time of day. A person is a
*principal* at the edge of each request and a key in the record that differs per article (author) and per item
(voter). A browser's principal is the SHA-256 of a secret it keeps (`localStorage` `qa-key`); the robot's will be an
HMAC of the platform id under `DOOR_SECRET`.

## core

```sh
cd worker/core
npm install --legacy-peer-deps      # npm 10's peer resolution fails on this tree without the flag
npm test                            # vitest inside workerd, local D1; nothing reaches Cloudflare
npm run typecheck
```

Local run: put test-only values in `core/.dev.vars` (gitignored): `AUTHOR_SECRET`, `LIMIT_SECRET` (64 hex each),
`ADMIN_TOKEN`, `DEV_NO_TURNSTILE=true`, `ALLOWED_ORIGINS=<the page's origin>`, optionally `AUTO_PUBLISH=true`. Then
`npm run db:migrate:local` and `npx wrangler dev --test-scheduled`; `GET /__scheduled` runs the screening. Mount the
site with `participation: "<the worker's URL>"` to see comments in the Read tab.

Screening (cron, every 10 minutes): duplicates on the same article are rejected; texts with an email, a phone number,
a handle, a link or look-alike letters are held for a moderator; the rest go visible only with `AUTO_PUBLISH=true`,
otherwise they wait for a moderator too. Rejected and withdrawn texts are emptied after `RETENTION_DAYS`.

Moderation, until the console (10.5): `GET /admin/api/queue` and `POST /admin/api/decide`
`{id, action: "approve"|"reject", reason, moderator}` with `Authorization: Bearer $ADMIN_TOKEN`.

Archive: `python3 pipeline/export_participation.py <api>` writes `data/participation/visible.json`.

**Deployed** (plan 9.6, 2026-12-06): the database, the Turnstile site key and the custom domain are in
`wrangler.toml`; the four secrets are on the Worker and in the user's login Keychain under
`atlasiran-participation-core`. `AUTHOR_SECRET` must never change: every pseudonym depends on it. Redeploy with
`npx wrangler deploy` (ask first). Comments reach the site only when Atlas's `src/routes/constitutions/+page.svelte`
passes `participation: "https://api.atlasiran.org"`, and that waits for 9.5: the moderation policy and privacy note,
a named moderator, and a check that Turnstile works from inside Iran.

Files copied from the author's participation prototype say so in their first lines: `keys.ts`, `textcheck.ts`, parts
of `http.ts`, the test setup and `test/golden-keys.json` from commit `cbec931`; `screen.ts` from uncommitted work in
progress there (6 Dec 2026). `keys.ts` uses the prototype's key construction, so the two systems must **never share a
secret**: with the same `AUTHOR_SECRET` or door secret, one person would get the same keys in both, and their records
could be linked. Atlas's secrets were generated new on 6 Dec 2026.
