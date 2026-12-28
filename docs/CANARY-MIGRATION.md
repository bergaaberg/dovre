# Dovre 2.0 Migration Map & Pilot Plan

Part of [#625](https://github.com/bergaaberg/dovre/issues/625). Relates to:
- [`#639`](https://github.com/bergaaberg/dovre/issues/639) — composable blocks & 1C `ActionDescriptor[]` (`src/canary/blocks.ts`, merged in PR `#650`)
- [`#642`](https://github.com/bergaaberg/dovre/issues/642) — unified `OperationSpec` & Rust/WASM resolver/completions (`src/canary/operations.ts`, `src/canary/resolve.rs`, `src/canary/resolve.ts`, merged in PR `#651`)
- [`#640`](https://github.com/bergaaberg/dovre/issues/640) — refreshable snapshot store & Hub (`src/canary/snapshot.ts`, draft PR `#652`)
- [`#643`](https://github.com/bergaaberg/dovre/issues/643) — independent GitHub read provider (`src/canary/github.ts`, draft PR `#653`)
- [`#641`](https://github.com/bergaaberg/dovre/issues/641) — semantic `--cx-*` tokens & Editorial/Workbench skins (`src/ui/style.ts`, draft PR `#654`)
- `#644` — block renderer (consumes `#639` data & `#641` primitives)
- `#645` — multi-repo / local checkout & Rex launch scope (2C hybrid)
- `#648` — GitHub snapshot integration & review flow

This document is inventory and migration planning only. Production `PACK_API` (`"2.15"` in `src/packs/types.ts`) and external pack repos remain untouched.

## 1. Current Contract vs Canary SDK

| Capability | Production `PACK_API 2.15` (`src/pack.ts`, `src/packs/types.ts`) | Canary SDK (`src/canary/*`, `src/ui/style.ts`) | Gap / Notes |
|---|---|---|---|
| **Data access** | `ctx.snapshot()` (`Snapshot` from `src/gather.ts`), `ctx.db` (`migrations` or `db: "raw"`), `ctx.store` (KV), `ctx.bindings` (`requiredBindings`/`bindings`), `via: "forge"` (`Forge` in `src/forge/types.ts`), `ctx.run` (`requiredBinaries`/`binaries`), `wasm` (`WasmFile`) | Pure JSON `CanaryPack` / `View` / `Entry` (`src/canary/pack.ts`); refreshable `createSnapshotStore()` with explicit `idle`/`ok`/`empty`/`stale`/`offline`/`error` states (`src/canary/snapshot.ts`, `#652`); independent read-only GitHub provider (`src/canary/github.ts`, `#653`) | **Gap:** no pack-facing D1/migrations/KV contract, service-binding wrapper, or `ctx.run`/binary contract in canary yet. |
| **Pages & UI** | Hono `routes(app, ctx)` returning HTML via `ui/kit.ts` (`html``), custom `styles`, client `script`/`files`, SVG charts (`ColumnChart`, `FunnelDiagram`, `HBars`, `Heatmap`, `SankeyChart`, `StackedBar`, `chart.columns`) | Pure serializable `metrics`, `bar`, `table`, `properties`, `columns`, `section` blocks (`src/canary/blocks.ts`), strict HTML/style/scheme validators, semantic `--cx-*` tokens + Editorial/Workbench skins (`CANARY_STYLE` in `src/ui/style.ts`, `#654`) | **Gap:** no rich SVG charts beyond `bar` (`Heatmap`, `SankeyChart`, `FunnelDiagram`, time-series `ColumnChart`), no custom client `script`/WASM UI mounts (`code-review`, `duckdb`, `markdown`, `json`). |
| **Commands, search & agents** | `pages()` (Ctrl K), `lookups` / `tools` (MCP & agent lookups), retired `acts`/`bino` shims (`src/packs/acts.ts`, `dovre_map`) | Single `OperationSpec` schema (`src/canary/operations.ts`) powering Rust/WASM `RESOLVE` and `COMPLETE` (`src/canary/resolve.rs`, `src/canary/resolve.ts`), `/api/complete`, structured 400 JSON errors, `data-completions`, zero record IDs in serialized schema | **Gap:** MCP tool bridge and full-text search index projection from `OperationSpec` are not yet wired. |
| **Settings & onboarding** | `manifest.settings` (`PackSetting` with `choices`, `kind: "number"`, `default`, `secret`, `namesKeys`), `onboard` steps (`Pack.setup`), `roles`, `answers`, `markers` | Not modeled in canary `CanaryPack` yet | **Gap:** settings schema, secret redaction, onboarding step state, and checkout marker discovery still live exclusively in `PACK_API 2.x`. |
| **Actions & writes** | `writes` registry, `ConfirmSubmit`, `strictOrigin`, ad-hoc POST routes, `data-undo` verified writes, `recentActions` audit log (`src/actions/deploys.ts`) | **1C unified read/write:** `mutates: true` operations paired with typed `ActionDescriptor[]` (`src/canary/blocks.ts`); reads/GET/Terminal never execute writes; writes require confirmed `POST /act` with origin check, write policy, optimistic `version`, and audit log | **Gap:** multi-item bulk selection actions (e.g., `deploys` `/deploys/bulk` up to 20 ticked runs) and `data-undo` rollback descriptors are not yet modeled on `ActionDescriptor`. |
| **Live updates & notifications** | `refresh(ctx)`, `everyMs`, `crons`, `ctx.publish([id])`, `needs()`, `rings`, `banner()` | `createSnapshotStore()` coalescing + 1 queued follow-up, generation/post-stop discarding, change-deduplicated `Hub` publishing (`src/canary/snapshot.ts`, `#652`) | **Gap:** `needs()`, `rings` push/notification routing, cron trigger declarations, and global `banner()` are not yet projected from canary snapshots. |
| **Local vs hosted affinity** | `execution: "any" \| "local-only" \| "hosted-only"`, `rex: true`, `pageData: "cached"` | **2C hybrid multi-repo:** `WorkspaceScope` portfolio views + selectable active checkout for local Git/Rex `cwd`; `enabled: false` maps missing sources to `offline` (`src/canary/snapshot.ts`, `src/canary/rex.ts`) | **Gap:** production `execution` gating and remote bridge dispatch for hosted-to-Mac Rex/agent calls are still in `src/bridge/`. |
| **Inter-pack composition** | `requires`, `uses`, `replaces`, `slots` / `hosts` (`ctx.fill`, `ctx.fillOwn`) | Flat pack directory & view composition; no cross-pack slot injection or `replaces` aliasing | **Gap:** `slots`/`hosts` (e.g., `deploy.prod`, `ai.summary`, `agents.panel`, `worktree.actions`, `session.resume`) and `replaces` (`tasks` replacing `todo`) need explicit contracts before full migration. |

## 2. Pack Inventory

### Core packs (`src/packs/core/*/index.ts`)

| Pack | `api` | Execution / Deps | Key hooks & features | Canary fit & blockers |
|---|---|---|---|---|
| `deploys` | `PACK_API` | `any`, `via: "forge"` | `routes`, `nav`, `pages`, `ctx.snapshot()` (`deploys`), `ctx.fill("ai.summary" / "deploy.prod")`, `recentActions`, single & bulk approve/reject + `rejectSuperseded` (`src/packs/core/deploys/index.ts`) | **Best small pilot.** No custom CSS/JS or DB migrations; clean tabular/metric view + confirmed writes. Only gaps: optional bulk action & `deploy.prod`/`ai.summary` slot enrichment. |
| `prs` | `PACK_API` | `any`, `via: "forge"` | `routes`, `publish` | Strong early follow-up once `#643`/`#648` land. |
| `issues` | `PACK_API` | `any`, `via: "forge"`, `uses` | `routes`, `refresh`, `needs`, `tools/lookups`, `publish` | Strong early follow-up; tests `needs` + `OperationSpec` parity with `tools/lookups`. |
| `dependabot` | `PACK_API` | `any`, `via: "forge"` | `routes`, `publish` | Very small read-heavy forge pack; trivial after `prs`. |
| `history` | `PACK_API` | `any`, `via: "forge"` | `refresh`, `publish` | Pure snapshot/timeline data; maps cleanly to `#639` timeline/table blocks. |
| `stacks` | `PACK_API` | `any`, `via: "forge"` | `routes`, `slots` | Needs stack graph/list representation + retarget write action. |
| `todo` | `PACK_API` | `any`, `uses: ["agents"]` | `routes`, `slots`, `writes`, `publish`, DB storage | Superseded by `tasks` in `dovre-home`; tests DB-backed list CRUD. |
| `agents` | `PACK_API` | `any`, `rex: true` | `routes`, `refresh`, `needs`, `slots`, `writes`, `publish`, session/worktree state, ask `banner` | Core Rex/local bridge pack; waits on `#645` and `banner`/`slots`. |
| `autoreview` | `PACK_API` | `any`, `via: "forge"`, `requires: ["agents"]` | `routes`, `refresh`, `needs`, `slots`, `writes`, `publish` | Depends on `agents` share contract; migrate after `agents`. |
| `reviews` | `PACK_API` | `local-only`, `uses` | `routes`, `refresh`, `slots`, client `script` | Diff viewer needs custom client rendering / WASM support. |
| `terminal` | `PACK_API` | `local-only` | `routes`, `slots` (`agents.panel`, `worktree.actions`, `session.resume`) | Interactive PTY host; stays a dedicated local capability, not a block pack. |

### Representative external packs (`/Users/andreasberg/src/dovre-home/packs/*/index.ts`)

| Pack | `api` | Execution / Deps | Key hooks & features | Canary fit & blockers |
|---|---|---|---|---|
| `tasks` | `"2.11"` | `any`, `db` (`tasks_*`), `replaces: ["todo"]`, `uses`, `rex: true` | `styles`, `routes`, `refresh`, `needs`, `writes`, `publish`, client `script`, quick-add parser, private-vs-shared `ctx.viewer()` scoping | **Best first complex follow-up.** Exercises persistence, board/list/detail views, typed filters, mutations, privacy scoping, `replaces`, and Rex launch. |
| a private ops pack | `"2.6"` | `hosted-only`, service binding | `styles`, `routes`, `refresh`, `writes`, `tools/lookups`, `publish`, multi-tab ops dashboards, customer/money two-click writes | **Best second complex follow-up.** Stress-tests dense metrics/charts, hosted service bindings, multi-tab navigation, and high-stakes confirmed writes. |
| `inbox` | `"2.6"` | `hosted-only`, binding | `styles`, `routes`, `refresh`, `writes`, `publish` | Good hosted queue/detail candidate after `tasks`. |
| `topo` | `"2.13"` | `any` | `styles`, `routes`, `refresh`, `needs`, `slots`, `writes`, `tools/lookups`, `publish` | Needs graph/canvas visualization beyond `#639` blocks. |
| `logs` | `"2.6"` | `db`, binding | `tools/lookups` | Streaming/query-centric; benefits from `OperationSpec` typed filters. |
| `signals` | `"2.6"` | `hosted-only`, binding, `uses` | `styles`, `routes`, `refresh`, `slots`, `tools/lookups`, `publish` | Metrics/alerting pack; maps cleanly once chart blocks exist. |
| `health` | `"2.6"` | `db`, binding, `uses` | `styles`, `routes`, `refresh`, `slots`, `tools/lookups`, `publish` | Status/table/metric heavy; good fit for `#639` blocks. |
| `autobrawl` | `"2.6"` | `hosted-only`, `AUTOBRAWL` binding | `styles`, `routes`, `refresh`, `needs`, `tools/lookups`, `publish` | Compact ops dashboard + report-done write. |
| `dovre-cloud` | `"2.6"` | `hosted-only`, binding | `routes`, `refresh`, `needs`, `writes`, `tools/lookups`, `publish` | Clean metrics/table + confirmed writes candidate. |
| `releases` | `"2.6"` | `any` | `routes`, `refresh`, `publish` | Simple read-only timeline/table candidate. |
| `code-review` | `"2.0"` | `binaries`, `wasm` | `routes`, `slots`, client `script` | Requires browser WASM & diff DOM hook; out of scope for block-only projection. |
| `duckdb` | `"2.2"` | `bindings`, `binaries`, `wasm` | `styles`, `routes`, `refresh`, `tools/lookups`, `publish`, client `script` | Interactive SQL workbench; stays custom-surface / hybrid. |
| `json` / `markdown` | `"2.0"` | `wasm` | `routes`, `script` (+ `slots` for `markdown`) | Client utility tools; out of scope for initial block migration. |
| `themes` | `"2.4"` | `any` | Theme palette tokens (`Pack.themes`) | Maps naturally to `#641` skin tokens if custom skins are later enabled. |
| `intentative` / `lookup` | `"2.6"` | `hosted-only`, binding | `styles`, `routes` (+ `tools/lookups` for `intentative`) | Small hosted read-only apps; easy later candidates. |

## 3. Pilot Selection

### Small pilot: `deploys` (`src/packs/core/deploys/index.ts`)
- **Why:** Self-contained core pack with `execution: "any"`, zero custom CSS, zero client JS, zero DB migrations, clear data model (waiting runs + recent `deploy.*` decisions), and well-defined owner-checked writes (`decide`, `rejectSuperseded`).
- **What it proves:**
  - Dual projection from existing gathered `Snapshot.deploys` + `recentActions` into `#639` `metrics`, `table`, `properties`, and `ActionDescriptor[]` blocks.
  - Typed `#642` operations (e.g., `packs deploys`, `packs deploys run <id>`, and confirmed `mutates: true` approve/reject operations).
  - `#641` Editorial/Workbench skins and mobile responsive tables (`cx-col-secondary` hides secondary columns at `<= 760px`).
  - Validates the **bulk action gap** (single approve/reject first; bulk selection designed cleanly before expanding).

### Complex follow-up 1: `tasks` (`dovre-home/packs/tasks`)
- **Why:** Exercises nearly every non-trivial app capability in one pack: D1 persistence (`tasks_*` tables), board/list/detail layouts, typed filter/sort operations, quick-add mutations, `replaces: ["todo"]`, Rex launch (`rex: true`), and **per-viewer privacy scoping** (`ctx.viewer()` ensuring private tasks never leak into lookups, feeds, or shared views).
- **What it proves:** Whether `OperationSpec` + `ActionDescriptor[]` + `createSnapshotStore()` can replace bespoke HTML/JS routes without sacrificing speed, privacy, or keyboard-first workflow.

### Complex follow-up 2: a private ops cockpit (in its instance's repository)
- **Why:** Hosted-only ops cockpit over a service binding with dense multi-tab views, historical trends/charts, customer/money two-click writes, and non-trivial user-segment tables.
- **What it proves:** Whether `#639` needs a declarative chart primitive (time series / stacked bars / funnel) and how `hosted-only` service bindings plug into `#640`'s snapshot store.

## 4. Compatibility, Zero-Duplication, Testing & Fallback Plan

1. **Single domain/model core, thin dual projections:**
   - Keep each pack's fetchers, filters, validation, owner allowlists, and write handlers (`act.ts`, `model.ts`, `store.ts`) as the single source of truth.
   - Add a thin canary adapter (`canary.ts`) emitting pure `CanaryPack` (`blocks`, `operations`, `ActionDescriptor[]`) alongside the existing `PACK_API 2.x` Hono/HTML `view.ts` projection. Never fork business logic or permission checks.
2. **Safe fallback:**
   - Production `PACK_API 2.15` remains active and untouched during canary validation.
   - Packs without a canary projection continue working in production unchanged; canary views fall back to existing `sections`/`rows` rendering when `blocks` are absent.
3. **Dual contract testing:**
   - Run pack model tests once against the shared domain layer.
   - Add parity tests verifying both projections expose the same record IDs, status classifications, owner/viewer privacy boundaries, and write refusal semantics.
   - Validate canary outputs through `#639` block validators (`src/canary/blocks.ts`) and `#642` native Rust + WASM resolver/completion tests (`pnpm canary:test`, `pnpm canary:worker-test`).

## 5. What Requires a Future Public `PACK_API 3.0` Bump

Keep work **additive or private in `src/canary/`** (no public major bump) while:
- Introducing optional `blocks`/`actions`/`operations` metadata alongside existing `PACK_API 2.15`.
- Testing `#640` snapshot store, `#641` `--cx-*` tokens/skins, `#643` GitHub provider, and `#644` renderer behind the canary.
- Allowing a pilot pack (`deploys`) to carry an opt-in dual projection.

A **public `PACK_API 3.0` major bump** (`src/packs/types.ts`, `test/sdk.test.ts`) is required **only** when making breaking contract changes:
1. Removing or replacing raw Hono `routes(app, ctx)` HTML rendering as the primary pack UI contract.
2. Removing `Pack.styles` / custom stylesheet injection in favor of `--cx-*` semantic tokens and declarative block primitives.
3. Replacing `writes` + ad-hoc POST handlers with mandatory 1C `ActionDescriptor[]` + `mutates: true` `OperationSpec` routed through `POST /act`.
4. Removing legacy compatibility shims (`src/packs/acts.ts`, retired `bino.face` / `about` hooks).
5. Changing `PackContext` storage (`ctx.db`/`ctx.store`), `Snapshot`, or `Forge` signatures in a non-backward-compatible way.
6. Making cross-pack `slots`/`hosts` or `replaces` strictly typed against declarative blocks instead of `Html`.
