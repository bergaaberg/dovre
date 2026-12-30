# Dovre 2.0 Canary Pack SDK (`src/canary/blocks.ts`)

This private contract lets canary pack authors compose pages from typed, serializable blocks, record properties, and actions without authoring HTML, scripts, or inline styles. Blocks are the way to draw a page, since every view of Dovre can show them. The one exception is `app` (below), for a part of a page that blocks can't do. It does **not** change the public `PACK_API`.

## Minimal pack

Existing `Entry[]` packs keep working unchanged:

```ts
import { workspace, type Pack } from "./pack.ts";

const notes: Pack = {
  id: "notes",
  name: "Notes",
  icon: "pen",
  about: "Quick team notes.",
  shortcut: "n",
  entries: [
    { id: "N-1", title: "Kickoff", note: "Today", group: "Recent", detail: "Scope agreed." },
  ],
};
```

## Composable page and record fields

Attach optional `page` to a `Pack`, and optional `properties`, `blocks`, or `actions` to an `Entry`:

- **`metrics`**: KPI strip (`{ label, value, note?, tone?, command? }[]`).
- **`bar`**: horizontal distribution bar (`{ label, value, tone?, command? }[]`, non-negative finite numbers).
- **`table`**: structured rows with typed columns (`align`, `priority: "primary" | "secondary"`), cell tones, and optional compact `summary`.
- **`properties`**: key/value inspector rows (`{ label, value, tone?, command?, mono? }[]`).
- **`columns`**: grouped cards (`{ title, items: { id, title, note?, tone?, command?, meta? }[], empty? }[]`).
- **`section`**: top-level grouping wrapper (`{ title, note?, blocks: LeafBlock[] }`). Nesting `section` inside `section` is rejected.

Two reference fixtures live in `composableFixtures()` in `src/canary/blocks.ts`:
1. **`reviews`**: metrics + check distribution bar + PR table + record property inspector + Rex/CI actions.
2. **`board`**: board status metrics + section-wrapped column board + record properties + checklist block + agent/completion actions.

## 1C typed actions (`ActionDescriptor`)

Actions are declarative descriptors, never raw form markup or POST URLs:

```ts
{
  id: "review-in-rex",
  op: "agents.review",
  label: "Review in Rex",
  question: "Open a read-only review of northwind/web #415 at a81f3c2d9e04?",
  writeKind: "agents.rex",
  version: "a81f3c2d9e04",
  tone: "accent",
  fields: [
    {
      name: "agent",
      label: "Agent",
      kind: "select",
      defaultValue: "claude",
      options: [{ value: "claude", label: "Claude" }, { value: "codex", label: "Codex" }],
    },
  ],
}
```

Reads never execute actions. The host renders a button from the descriptor, asks its `question` first only where the pack's `defaultClicks` sets that `writeKind` to `"twice"`, and enforces cookie auth, exact origin, write policy, optimistic `version` check, and audit logging.

## Validation & security bounds

`workspace()` validates every `page`, `properties`, `blocks`, and `actions` payload **after** all views are registered:

- Enforces bounds in `BLOCK_LIMITS` (blocks, columns, rows, fields, actions, options, string lengths).
- Rejects control/bidi characters, HTML tags (`<...>`), inline `style=`, and `javascript:` / `data:` / `vbscript:` schemes.
- Rejects invalid IDs/keys, duplicate IDs, unknown table cell/tone keys, negative/NaN bar values, nested sections, and select fields without valid options.
- Verifies every `command` reference resolves through `viewFor(views, cmd)`.

## Reading order & extension points

- **`blocksToText(blocks)`**: canonical reading-order lines for compact screens, Terminal, and CLI.
- **`blocksToSections(blocks)`**: fallback projection into legacy `Section[]` so existing renderers stay compatible until `#644` lands.
- **For `#641` (design system)**: style primitives for `.cx-metrics`, `.cx-bar`, `.cx-table`, `.cx-props`, `.cx-columns`, `.cx-section`.
- **For `#642` (command engine)**: register `ActionDescriptor.op` entries with `mutates: true` in the unified operation schema.
- **For `#644` (renderers)**: render `view.blocks` and `view.actions` natively in Workspace, mobile sheets, Terminal, and CLI while preserving `view.sections` fallback.
- **For `#645` (Now/Today projections)**: consume stable record IDs, tones, and command references directly from packs.

## A pack in your own repository

A pack for one instance's app lives in that instance's repository and reaches the hosted Worker as an `InstancePackFactory` (`src/canary/instance.ts`). It imports core only as `dovre/canary/sdk.ts`, and `dovre/canary/sdk-testing.ts` in its tests.

```ts
import type { InstancePackFactory } from "dovre/canary/sdk.ts";

export const shop: InstancePackFactory = ({ env, now }) => {
  let open = false;
  return {
    id: "shop",
    async refresh() { open = await (env.SHOP as ShopOps).isOpen(); },
    pack: () => ({ id: "shop", name: "Shop", icon: "chart", about: "The shop.", summary: open ? "Open" : "Closed", entries: [] }),
    async act(input) { /* one of its confirmed actions */ return { ok: true, message: "Done." }; },
  };
};
```

- The factory runs once per Worker copy, so what the pack keeps lives in the closure. `env` is the Worker's bindings, vars and secrets.
- `refresh()` reads: before the first page, on every background refresh, on cron and after a successful write. One that throws, or takes over 15 seconds, is logged and the pack is shown as it stands.
- `pack()` only builds, from what `refresh()` kept. If it throws, the pack says it's unavailable and the others stay. What it puts in `contributions` shows on Now, and Signals keeps it and rings for it (`docs/CANARY-HOSTED.md`).
- `act()` gets the pack's actions, the ops that start with `<id>.`, after core has checked the view, the version and the fields. Core logs them and refreshes everything after one that worked. `currentActor()` is who's signed in.
- When the pack can't read its app, it sets `stale: true` in `contributions`. Signals then keeps what it flagged earlier instead of clearing it.
- The IDs `tasks`, `deploys`, `db`, `system` and `signals` are core's.

## Packs from outside core (draft)

`src/canary/contract.ts` is another way to write such a pack, exported from `dovre/canary/sdk.ts` too. An `InstancePackFactory` keeps its own state, builds core's `Pack` itself and runs hosted only. With this one the host does the reading, storage, isolation and refreshing, and the pack is a definition; it runs hosted and in local live mode. It's a draft and will change. `src/canary/pack-runtime.ts` runs such packs, and `test/canary-contract.test.ts` has a whole one.

| Stage | Hook | What it can reach |
| --- | --- | --- |
| Read | `sources.<name>.load(ctx)` | Its settings, tables and small state. Runs on the host's schedule. |
| Read | `details.load(ctx, { id, viewer })` | The same. Runs when a record is opened, and again before a write from its page. |
| Show | `show({ sources, viewer, now, ui })` | Nothing but its arguments. Synchronous, and called once per viewer. |
| Write | `actions.<name>.run(ctx, input)` | The same as a read. Runs only after a `POST /act` from its page. |

- Wrap each source in `source()`, and what a record reads in `details()`, so `show` knows its type.
- Draw with `ui` (`src/canary/pack-ui.ts`): `ui.record`, `ui.table`, `ui.board`, `ui.facts`, `ui.metrics`, `ui.chart`, `ui.stream`, `ui.markdown`, `ui.act` and `ui.field`. It makes text safe, makes ids a command can carry, cuts long lists and says so, and skips what's `false` or missing. Clean text you place yourself, such as `summary`, with `ui.text`.
- A pack never runs programs. `ctx.forge` reads issues from the code host and says who this Dovre is signed in as there (`me()`), and `ctx.checkouts` lists what's checked out (`src/canary/services.ts`). A missing one throws when it's used.
- Local live mode loads the modules named in `DOVRE_CANARY_PACKS`, separated by commas. Each exports `packs`, a list. The hosted Worker takes the same definitions in `createHostedWorker({ packs })`, next to any factories.
- A source throws when it fails. Its last data stays, marked stale.
- A page or record offers a write with `do: "<name>"`. The host names the operation, runs it on the first press, logs the outcome and reads the pack's sources again. Say `clicks: "twice"` to ask first, only for what can't be undone or what reaches a customer or the public.
- `input.target` comes from the page the server built. Check it against the real thing before writing.
- `viewer` is a verified email when hosted and missing locally. `show` without one is the view everyone shares, so leave out what's one person's own. Signals keeps what that view flags and rings everyone for it.
- Hosted, a pack's settings are the Worker's vars and secrets, its tables and small state are in `DB`, and there are no checkouts. Nothing runs on a timer: every refresh reads every source, whatever its `everyMs`, and a source has 15 seconds before it counts as failed.
- A pack that throws or shows something invalid becomes a page that says it can't be shown, and Dovre's log says why: everyone signed in reads the page, so an exception's text never goes there. One that can't run, for want of a setting say, says so on its page. Other packs carry on. What a source's read throws is shown on the status page, like core's own sources, so keep secrets out of it.
- An action answers `{ ok: false, message }` for a refusal the person should read. What it throws goes to Dovre's log only, and the page says that something went wrong.
- `show` answers at once. One that answers with a promise can't be shown.
- A pack whose id is one of Dovre's own (`tasks`, `commits`, or `todo`, which Tasks replaces) is left out, and the log says which one has it.
- A pack links only to its own commands. A fact can lead out of Dovre instead, with an https `url`, and opens in a tab of its own.
- A pack that signs in elsewhere has `signIn`. An action makes the address and answers with it as `goTo` (https only), so pressing it goes straight to the other site. The browser comes back to `ctx.callbackUrl` (`/callback/<id>`), and on to the pack's page when it went well. Nobody is signed in to Dovre there, so `finish` takes only a one-time state the pack made itself. Local only so far.
- A pack that other apps send data to, such as telemetry, has `ingest`. They post to `ctx.ingest.url` (`/ingest/<id>/…`) with a bearer token instead of Dovre's cookie, and the host checks the token, the size and the rate before `take` sees the body. `ctx.ingest.newToken()` makes the one token, in an action, and it can only be read then. It lets an app send and never read. Local only so far.
- A pack that opens files has `files`: a label and the endings it takes, such as `.csv`. Its page then has a place to drop them, or choose them, and the whole page takes a drop. `take` gets each file's name and its bytes as they arrive, a copy, and `next` opens what became of it. Only Dovre's own page can send one. Local only so far.
- A pack that needs more than blocks, such as results while typing or something that changes step by step, has `app`: a script (an ES module as text, its default export called with `{ root, call, signal, onChange, motion }`), its styles, and the `calls` the script can make. It's drawn under the page's blocks, or in their place and first on the page with `covers: "blocks"` (`"page"` when it can do the page's actions too), in Workspace only: Terminal, the CLI and a hosted Dovre have the blocks, and a line that says there's more. A call answers with one value or several as they come, and what's in it isn't logged or kept. Mark one that changes something `writes`: Dovre logs that it ran and how it went, and reads the pack's sources again. A call runs on the first press and Dovre doesn't check that the page was up to date, so check the real thing first, and keep what can't be undone, or what reaches a customer or the public, an action with `clicks: "twice"`.
- What `app` draws stays in its own box, and its styles hold in there only; one with a bracket that isn't closed, or closed too often, stops the pack. Buttons and fields have Dovre's look without any styles. Live updates and actions swap the blocks around it and leave what's drawn alone; `onChange(fn)` hears of each. `motion` is Dovre's own (`animate`, `count` and `paint`, in `contract.ts`), and already keeps still for someone who wants less motion. When the script fails, what it covers comes back. The script runs as Dovre's own page, so it can do whatever the person can there, other packs' actions included: run only packs you trust, and put text from elsewhere in as `textContent`, never as HTML. That's why it's local only: a hosted Dovre needs a limit on this first.

## An instance on your own machine (draft)

`src/canary/local.ts` serves Dovre 2.0 on 127.0.0.1 with an instance's packs, checkouts and code host, github.com or GitHub Enterprise, and no samples:

```ts
import { startLocal } from "dovre/canary/local.ts";

await startLocal({ packs, owners: "acme", forgeHost: "acme.ghe.com", forgeToken, codeDir, dbPath: "data/2.0/dovre.sqlite", token, port: 4850 });
```

Run `pnpm canary:build` in core first. A pack's source has a minute before it counts as failed. Give it a database of its own, never one an older Dovre uses. It follows the twelve checkouts used last, unless `repos` names others. Without `forgeToken` there are no pull requests, issues or deploys. Without any repo it still starts, with your packs, Tasks and a Setup page that says what's missing.

With `rex: {}` it shows the agents running in a Rex session, starts one in the repo in front, and hands one a task with its own words; without it there are no agents. Which session is chosen on the Agents page, and can be changed there while Dovre runs. It is kept in the database, and still found when the session is renamed, or made again under the same name. A task an agent still has open in another session is not started again. It offers those of `claude`, `codex` and `agy` that are on the PATH, on Windows only as an `.exe`: a `.cmd` shim runs through cmd.exe, which would read a task's text as commands. An agent works in the repo's main checkout. A task whose pane is gone can be started again. `src/bridge/rex.ts` picks every command and folder.
