# {{name}} — Hosted Dovre 2.0 Canary

This Worker runs the Dovre 2.0 canary on Cloudflare Workers using `createHostedCanaryWorker` from `dovre/canary/worker.ts`.

## Setup checklist

1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Create the D1 database and paste the returned `database_id` into `wrangler.jsonc`:
   ```bash
   wrangler d1 create {{db}}
   ```
3. Configure Cloudflare Access in `wrangler.jsonc` (`vars`):
   - `CF_ACCESS_TEAM`
   - `CF_ACCESS_AUD`
   - `ALLOWED_EMAILS` (comma-separated allowlist)
   Until both `CF_ACCESS_TEAM` and `CF_ACCESS_AUD` are set, every request fails closed with `404`.
4. Set optional secrets:
   ```bash
   wrangler secret put GITHUB_TOKEN
   wrangler secret put SKRIBB_OPS_SECRET
   wrangler secret put VAPID_PUBLIC_KEY
   wrangler secret put VAPID_PRIVATE_KEY
   wrangler secret put VAPID_SUBJECT
   ```
5. Optionally enable the `SKRIBB` service binding in `wrangler.jsonc` (see `../dovre/docs/CANARY-HOSTED.md` for adapting RPC entrypoints).
6. Run locally:
   ```bash
   pnpm dev
   ```
7. Apply migrations and deploy when ready:
   ```bash
   pnpm deploy
   ```
