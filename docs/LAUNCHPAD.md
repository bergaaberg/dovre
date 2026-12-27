# Launchpad

Launchpad is a pack in Dovre 2.0 (`packs launchpad`) that shows your own apps: how each is doing, its figures and its alerts. An alert that needs you shows in Now, and rings where push is set up.

## Start or adopt an app

Run in the `dovre` folder:

```bash
pnpm launchpad new ../my-app
pnpm launchpad adopt ../existing-app
```

- `new` writes a small Cloudflare Worker that runs as it is, with a test, `AGENTS.md`, `CLAUDE.md`, `docs/ARCHITECTURE.md` and `peak.yaml`. It has no public address until you add a route.
- `adopt` adds only what's missing: those documents, and `src/ops.ts` with `src/dovre.ts` for Dovre to call.

Neither overwrites a file, commits, installs or deploys. `--dry-run` lists what would be written.

## What an app answers

```ts
health(): { tone: "ok" | "warn" | "bad" | "neutral", summary: string }
ops(): {
  metrics: { label: string, value: string }[],                                      // 12 at most
  alerts: { id: string, tone: "ok" | "warn" | "bad" | "neutral", title: string }[],  // 20 at most
}
```

`warn` and `bad` alerts show in Now until the app stops sending them. Keep an alert's `id` the same while it stands. Each question gets 5 seconds. An app that misses two reads in a row shows as not answering, and its last figures stay up, marked as such.

Launchpad only reads. An app that needs its own pages or buttons gets a pack of its own.

## Connect it

The connection is the whole setup; the app's name comes from the key (`APP_SHOP_FLOOR` is "Shop Floor").

- **A Worker in the same Cloudflare account**, in Dovre's `wrangler.jsonc`:
  ```jsonc
  "services": [{ "binding": "APP_MY_APP", "service": "my-app", "entrypoint": "Ops" }]
  ```
  The app's main file exports `Ops`. Deploy the app before Dovre: Cloudflare refuses a binding to a Worker that isn't there.
- **Anything else, and a local Dovre**, over HTTP: `APP_MY_APP_URL` (such as `https://my-app.example.com/_dovre`) and the secret `APP_MY_APP_TOKEN`. Dovre asks `GET <url>/health` and `GET <url>/ops` with the token as `Authorization: Bearer`. The address must be https, except on this computer.
