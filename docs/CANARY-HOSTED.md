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
wrangler secret put SKRIBB_OPS_SECRET  # Optional bearer token for SKRIBB /ops/*
wrangler secret put VAPID_PUBLIC_KEY   # Optional Web Push for cron alerts
wrangler secret put VAPID_PRIVATE_KEY
wrangler secret put VAPID_SUBJECT      # e.g. mailto:ops@example.com
```

## 5. Wire an optional `SKRIBB` service binding

Uncomment the `services` block in `wrangler.jsonc` to bind `SKRIBB`.

- **HTTP `/ops/*` entrypoint**: works directly with `createHostedCanaryWorker`.
- **RPC-only `Ops` entrypoint**: wrap `env.SKRIBB` in a small `ServiceBinding` shim inside `worker.ts` that maps `GET /ops/snapshot` and `POST /ops/...` requests onto your RPC methods before passing `{ ...env, SKRIBB: adapter }` to `createHostedCanaryWorker`.

## 6. Develop locally and deploy

```bash
pnpm typecheck
pnpm dev        # runs wrangler build (builds resolve.wasm) + local dev server
pnpm deploy     # applies remote D1 migrations, then deploys (run only when ready)
```

Cron (`*/5 * * * *`) refreshes Skribb state and runs `createCanaryNotifier()` so standing alerts are suppressed on the first tick and only newly appeared alerts deliver via Web Push when VAPID keys are set.
