# Hosted Dovre 2.0 Canary Worker

This guide prepares a standalone Cloudflare Worker instance running the Dovre 2.0 canary via `createHostedCanaryWorker` (`dovre/canary/worker.ts`). Production `dovre` packs (`PACK_API 2.15`) are untouched.

## 1. Scaffold the instance folder

From the `dovre` repository:

```bash
node scripts/canary-hosted-init.ts ../dovre-canary \
  --name dovre-canary \
  --domain canary.example.com \
  --repos owner/app,owner/api \
  --owners owner
```

This writes `worker.ts`, `wrangler.jsonc`, `package.json`, `tsconfig.json`, `wasm.d.ts`, `.gitignore`, and `README.md`. It never overwrites existing files, installs nothing, and deploys nothing.

## 2. Create and migrate D1

```bash
cd ../dovre-canary
pnpm install
wrangler d1 create dovre-canary-db
```

Paste the printed `database_id` into `wrangler.jsonc` under `d1_databases[0].database_id`. The template uses `migrations_dir: "../dovre/migrations"` so core tables (including `actions`) are applied before deploy; canary-specific tables (`canary_kv`, `canary_tasks_*`) are created lazily or by `tasksStore.migrate()`.

## 3. Configure Cloudflare Access (fail-closed)

The generated `wrangler.jsonc` sets `workers_dev: false` and `preview_urls: false` and leaves Access vars empty. Until configured, every request returns `404`.

Set in `wrangler.jsonc` `vars`:

- `CF_ACCESS_TEAM`: Zero Trust team name (or `<team>.cloudflareaccess.com`)
- `CF_ACCESS_AUD`: AUD tag of the Access application covering your custom domain
- `ALLOWED_EMAILS`: comma-separated list of permitted emails (lowercased during verification)

Service/machine tokens are always rejected on page and action routes.

## 4. Set secrets

Set only the secrets you use:

```bash
wrangler secret put GITHUB_TOKEN       # GitHub reads & waiting deploys
wrangler secret put VAPID_PUBLIC_KEY   # Optional Web Push for cron alerts
wrangler secret put VAPID_PRIVATE_KEY
wrangler secret put VAPID_SUBJECT      # e.g. mailto:ops@example.com
```

## 5. Add your own packs

A pack for an app of yours lives in your instance's repository, never in this one. Pass them to the Worker:

```ts
import { packs } from "../my-instance/packs.ts"; // wherever yours are

export default createHostedWorker({ wasm, packs });
```

[CANARY-SDK.md](CANARY-SDK.md#a-pack-in-your-own-repository) shows how one is made. Its service bindings go in the `services` block in `wrangler.jsonc` and its secrets through `wrangler secret put`; it reads both from `env`. The pack and the Worker must resolve `dovre` to the same checkout, because a write takes who is signed in from core's own module.

## 6. Connect your apps to Launchpad

Each app is one service binding named `APP_<NAME>`. See [LAUNCHPAD.md](LAUNCHPAD.md).

## 7. Connect the Workers' logs

Logs reads Cloudflare's Workers Observability: which Workers logged errors, one Worker's errors grouped by message or its newest lines, lines holding a text, and everything one request logged. It appears once either of these is set:

```bash
wrangler secret put CF_ACCOUNT_ID   # or under vars: the account whose Workers to read
wrangler secret put CF_API_TOKEN    # an API token with one account permission, Workers Observability: Read
```

Each page asks Cloudflare when it's opened, 7 days back at most, and nothing is stored. Addresses, tokens and query strings are blanked before a line is shown. The search text is part of the page's address, as in `packs logs search D1_ERROR --window 7d`, so a search can be kept or shared.

## 8. Watch your apps with Health

Health reads each app's requests, errors, deploys and D1 sizes from Cloudflare. Name your apps in `packs`:

```ts
import { health } from "dovre/canary/health.ts";

const watched = health({
  apps: [
    { id: "shop", name: "Shop", site: "https://shop.example.com", workers: ["shop-web", "shop-*"], databases: ["shop"] },
    // A Worker that only serves files never runs, so it's counted by its hostnames.
    { id: "site", name: "Site", workers: ["site"], hosts: { site: ["www.example.com"] } },
  ],
});

export default createHostedWorker({ wasm, packs: [watched] });
```

It needs `DB`, `CF_ACCOUNT_ID` in `vars`, and the secret `CF_API_TOKEN` with *Account Analytics: Read*, *Workers Scripts: Read* and *D1: Read*. Logs can use the same token when it also has its own permission. A name ending in `*` takes every Worker or database that isn't named elsewhere in the app.

One Worker copy reads every five minutes and shares the answer through D1. A failed read keeps the last numbers and says so, and after a rate limit nobody asks for 15 minutes. An app needs a look when at least 1 % of its requests fail or it has 100 errors in 24 hours, or when its traffic is five times a usual day. "Usual" needs three kept days, so that starts after three days.

## 9. Signals and phone notifications

Signals is on whenever there's a `DB`. It keeps what your packs and Launchpad flag as failing, blocked or waiting for a decision:

- Each one rings once, again if it turns red, and again after a day if it still stands. It clears by itself.
- Amber ones wait between 22:00 and 07:00 (`TZ_NAME`), and the digest at 07:00 says them. Red ones always ring.
- **Mute for a day** takes one off Now and keeps it quiet.

To get them on a phone, set the VAPID keys, open Signals → Phone there and press **Notify this device**. On an iPhone, add Dovre to the Home Screen first and open it from there.

Another Worker can raise its own over RPC. Export the entrypoint from your `worker.ts`:

```ts
export { Signals } from "dovre/canary/signals-entrypoint.ts";
```

Bind it there as `{ "binding": "SIGNALS", "service": "<this Worker>", "entrypoint": "Signals" }`, then call `env.SIGNALS.raise({ source, app, tone, title, href, dedupeKey })` and `env.SIGNALS.resolve(dedupeKey)`. Raising the same `dedupeKey` counts up instead of adding another.

## 10. Develop locally and deploy

```bash
pnpm typecheck
pnpm dev        # runs wrangler build (builds resolve.wasm) + local dev server
pnpm deploy     # applies remote D1 migrations, then deploys (run only when ready)
```

Cron (`*/5 * * * *`) refreshes every source and pack, then raises, clears and rings Signals. Without a `DB` it only refreshes.
