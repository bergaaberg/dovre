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

## 8. Develop locally and deploy

```bash
pnpm typecheck
pnpm dev        # runs wrangler build (builds resolve.wasm) + local dev server
pnpm deploy     # applies remote D1 migrations, then deploys (run only when ready)
```

Cron (`*/5 * * * *`) refreshes every source and pack, and runs `createCanaryNotifier()` so standing alerts are suppressed on the first tick and only newly appeared alerts deliver via Web Push when VAPID keys are set.
