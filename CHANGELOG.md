# Changelog

## Unreleased

Breaking:

- **Bino is gone** (pack API 2.14). The chat, its dock, its memory, the climb's "carry on with Bino" and its act, setting and layout cards are removed, with the `assistant` pack, `/bino`, `g b` and the hosted `BinoLookups` entrypoint (drop the `BINO_LOOKUPS` service binding and the `BinoLookups` export from an instance's worker). Packs still build: `about` and `acts` are retired (never called) and `bino.face` is ignored; a pack's `bino` lines and `lookups` now feed agents' map (`dovre_map`). The model reviews and review checks ask stays, as "Model for reviews" on Settings → Work (`ASSISTANT_VIA`, older `BINO_VIA`; `off` now means off).
- **Pack API 2.0** (#484). A pack written for 1.x shows as off ("written for pack contract 1, this Dovre speaks 2: update the pack") until it declares `api: "2.0"`. Moving a pack: `ctx.db` works only with `migrations` (its own tables) or the manifest line `db: "raw"`; `ctx.bindings` holds only `requiredBindings` and the new manifest `bindings` (ones it can do without); `ctx.checkouts()`, `ctx.checkout()` and `forge().owns` are always there; `ctx.can(what)` answers what's local only or needs your OK; `span.actions` is otel-sink's own place, not a core slot. A pack imports core only as `dovre/pack.ts` (`dovre/pack-testing.ts` in tests): core's `package.json` exports those and what an instance's worker wires up, not every file. In tests, `testContext` logs as `test.<kind>` unless you pass `{ id }`. The checklist is the 2.0 row in docs/ARCHITECTURE.md; what each 1.x minor added is in docs/PACK-API-1.md.

Added:

- **Logs** (2.0) reads your Cloudflare Workers' logs: which Workers had errors, one Worker's errors grouped by message with a stack, its newest lines, lines holding any text, and everything one request logged. It needs `CF_ACCOUNT_ID` and a `CF_API_TOKEN` that may read Workers Observability. Addresses, tokens and query strings are blanked, and nothing is stored. See docs/CANARY-HOSTED.md.
- **Launchpad** (2.0, #599) shows your own apps: how each is doing, its figures and its alerts, with what needs you in Now. An app is connected by one service binding named `APP_<NAME>`, or by a URL and a token. `pnpm launchpad new <dir>` starts an app and `pnpm launchpad adopt <dir>` prepares one you have, never over a file that is there. See docs/LAUNCHPAD.md.
- **Hosted cockpits ring** (#551). What needs you rings once on a hosted cockpit as it does locally: the hub keeps what each stream of needs has rung, so a need rings once whichever isolate gathered it. The instance's needs go to the pages drawn from its snapshot, a person's own snapshot's to them, a pack's needs to everyone, and a need that names a person (#542) only to that person, read as them for each address `ALLOWED_EMAILS` names. Settings → Notifications saves the cockpit's policy in D1 and shows what rang lately, and a pack's `ctx.ring` works hosted. An open Dovre page shows the notes in a browser that allows them; with no page open nothing rings (no Web Push yet).
- **A pack's need can name a person** (pack API 2.7): `PackNeed.person` is the email of the one person it's for, and only they are told of it (its ring, and what Bino hears). A need without it is everyone's on the cockpit, as before. On a local Dovre, where nobody is signed in, a need that names someone is left out (#542).
- **Packs** can read what shipped (pack API 2.6): `ctx.forge().shipped(since)` gives the PRs merged in the owners' repos since a day (92 days back at most), the releases published and the tags with no release, newest first, kept a few minutes like the other reads. GitHub answers it with a paged search per week and one query per owner; a forge a pack brings may leave it out.
- **Pack settings** can say their default and be numbers (pack API 2.5). A setting with a `default` reads as it while unset, Settings shows it beside the field ("Its default (Compact)"), and the overview marks the setting as changed only when it's set to something else. A `kind: "number"` setting is a number field kept within its `min` and `max`. The overview shows a choice's or a number's value now instead of "Set".
- **Packs** can offer themes (pack API 2.4): `Pack.themes` lists them as palette tokens, never CSS, and each shows on Settings → Look after Dovre's own while the pack is on. Dovre checks a theme's contrast the way it checks its own (text 4.5:1 on every surface, a control's edge and chart marks 3:1, each accent) and writes its styles itself; one that falls short is left out, and the pack's log says why. Switch the pack off and the page wears the system's theme until it's back.
- **Packs** can take another pack's place (pack API 2.3): with `replaces: ["todo"]`, a pack that's on holds My list off (the Packs page says which pack took its place) and answers for it: a pack reading `ctx.required("todo", …)` (New work's "Also put it on My list") reads the replacing pack's share instead, while that pack still reads My list to bring its items over.
- **Packs** can ask for cross-origin isolated pages (pack API 2.2, #304): with `isolated: true`, a pack's own pages get `Cross-Origin-Embedder-Policy: require-corp` beside the COOP every page has, so its script may use `SharedArrayBuffer` and WebAssembly threads. Pack files and dock pages send it too, so a worker or a dock still loads on such a page.
- **Packs**' WebAssembly files can be up to 128 MB (#304). Hosted, a module over 25 MB (the static assets' limit) goes to R2: `node ../dovre/src/packs/assets.ts --r2 <bucket>` before `wrangler deploy` sends each one once, and the Worker reads it from an R2 binding named `PACK_FILES`.
- **Packs** can run code on the server, apart from the app (pack API 2.1, #304): `Pack.server` (one bundled script, the `wasm` modules it uses, its `calls`) and `ctx.call(fn, input)`, plain JSON in and out, never throwing. Locally it runs in a worker thread of its own with no environment, and a call over its time (10 s by default, 30 s at most) ends the thread. Hosted, `node ../dovre/src/packs/servers.ts --out .servers --name <instance> --deploy` writes and deploys a Worker per pack, with its modules imported at build time and no URL or bindings, and prints the service binding (`SERVER_<ID>`) to add; Settings → Setup names one that's missing. In a pack's tests, `serverOf(pack)` runs its own.
- **Packs** get one door and what they used to reach into core for (pack API 1.24–1.41): `dovre/pack.ts` and `dovre/pack-testing.ts` (#473); `ctx.logged`, `ctx.run` with manifest `binaries`, `ctx.viewer`, `forge().owns` (#474); `ctx.store.kv` and `migrations`, a pack's own state and tables (#476); `ctx.mcp`, exact calls to one MCP server (#488); `namesKeys`, and `ctx.env` holding only the pack's own keys (#475); `assertApi`, a pack's declared `api` checked against what it uses (#482); shares and places of a pack's own (`hosts`, `ctx.fillOwn`, #477, #478); `ctx.soon`, follow-up refreshes without timers (#479).

- **Packs** can start agent turns (pack API 1.23). A pack asks for them in its manifest (`ai: { agent: { why, where, tools, lands } }`). On Settings → Packs → the pack you choose where it may run (read: plan mode in its checkout; sandbox: a fresh clone in a container), which repos (named, or all of yours), which other packs' tools it gets beside its own, and its dollars and turns a run. Turns run one at a time per pack, and their dollars count against the day's cap while they run. Anything that would ask for approval is refused. A sandbox run's commits reach the forge only as a draft PR, from the pack's own Confirm. Logged by cost and repo, never the prompt or the output. Local only (#467).
- **Packs** can ask the model (pack API 1.22): a pack says in its manifest what it wants and why (`ai: { text: { why } }`), and nothing is allowed until you allow it on Settings → Packs → the pack. There you choose the model size (small only, or any) and dollars a day. `ctx.complete({ system, user, size })` is a prompt in, text out, with no tools or files, through the route set in Settings → Work → Model for packs (`AI_VIA`, which replaces `SUMMARIES`). Each call is logged with when it happened, its cost and whether it answered, never the prompt or the reply. Local only for now. AI summaries keep their access (#466).

Changed:

- **Settings → GitHub calls shows your own** (#544). On a hosted cockpit, a member with a snapshot of their own sees their own token's quota and what gathering their work used. The cockpit's page counts only the cockpit's token, as before, now without anyone else's calls.
- **A person's kept data is sealed** (#544). On a hosted cockpit, a member's own snapshot, Stats weeks and kept GitHub answers are now kept in D1 sealed with `GITHUB_TOKEN_SEAL` (gzipped, AES-GCM, bound to the row), and their reads' keys are hashes. A D1 export no longer shows what they can see, including repos only they can see. Rows kept before this aren't read again: each is replaced on the person's next gather, or dropped with the usual clean-up.
- **Stacks keeps people apart** (#544). The "2 of 3 in a stack" line comes from your own walk, and a retarget's "done" or "not done" line shows only on the page of whoever pressed it. Before, one walk and one line were kept for everyone, so the next person could see someone else's.
- **Hosted Bino looks things up as whoever asked** (#544). A lookup Bino makes while answering runs in the Worker as the person whose message it's answering, so it reads their own snapshot where they have one. Before, it ran as no one and answered everyone from the instance's. The instance's `BinoLookups` entrypoint stays as it is.
- **Hosted Issues' needs are the operator's** (#544). Where people sign in with GitHub, the needs from Issues name the person whose token reads the instance's copy, so "Assigned to you" shows and rings only for them, not on every member's Today. Its brief line and what Bino hears as new are theirs too; someone with their own snapshot hears of their own issues, and a guest of the operator's hears nothing of them as theirs. With only `GITHUB_TOKEN`, and locally, nothing changes.
- **Agents setup** writes `.dovre/sandbox.json` the way Biome and Prettier print it, a short list on one line at the repo's own line width, so the PR passes the repo's format check (#301).
- **Moved** and **AI summaries** left core for dovre-packs (`movement`, `summaries`). An instance that wants them adds them (`pnpm packs add movement`, `pnpm packs add summaries`). Summaries already written carry over (#465, #466).

- **Packs** can open a PR that changes one file in the owners' repos: `ctx.forge().propose({ kind, repo, path, text, expect, title, body })`. It makes a branch, one commit and the PR, locally and hosted. `kind` must be one of the pack's `writes`, and the try is logged as `<pack>.<kind>`. First it reads the file again, and writes nothing if the file no longer says `expect`. Repos outside `REPO_OWNERS`, paths that aren't plain, and text over 512 kB are refused before GitHub is asked (#203).

Fixed:

- **A hosted Dovre 2.0 no longer gets stuck on "Dovre couldn't start"** after someone leaves while it starts. A Worker keeps only finished work between requests now, never a promise another request owns; the same goes for refreshes, table set-up, Logs and the Access keys.

## 0.6.0 (2026-10-27)

Added:

- **Self-host**: the Docker pane can see the host's containers when Dovre runs in Docker. It's opt-in, with a commented-out socket mount and `group_add` in `deploy/compose.yaml`; read the warning in docs/SELF-HOST.md first, since the socket is root on the host (#102).
- **Agent CLIs**: Settings → Work has a box per agent CLI (Claude Code, omp, Copilot CLI, agy, Codex) instead of a comma-separated list, and marks the ones not found here. Only ticked, installed ones are offered for turns and in the model pickers. `AGENT_HARNESSES` keeps its format (#107).
- **Packs** read the owners' repos through `ctx.forge()`: `repos()` lists them and `file(repo, path)` gives one file's text, read-only, locally and hosted, and kept a few minutes. Only repos of `REPO_OWNERS` and plain relative paths are read. Health uses it to read each repo's peak.yaml (#139).

Changed:

- **Harnesses** have one folder each in core, `src/agents/harnesses/<id>/`, with the agent host's filter split to match (`launcher/keep_<id>.go`). Adding one touches its folder, its keep file and one list (docs/ARCHITECTURE.md, "Extending") (#107).

## 0.5.0 (2026-10-27)

Added:

- **What Dovre sends**: a new Settings area lists every call Dovre can make to Dovre's own services, and the record of the ones it made (#145). The bridge writes each call home to `sent.jsonl` on its machine (field names and sizes, never values; frames counted per hour) and `dovre bridge sent` prints it. The hosted cockpit counts what each machine sent it. Download the record as JSON for a security review. A test fails if a call home skips the record. See [docs/SENT.md](docs/SENT.md).

## 0.4.0 (2026-10-27)

Breaking:

- **Topo** left core for dovre-packs (#147). Add it with `pnpm packs add topo`, then `pnpm add github:bergaaberg/peak#v0.1.0` in your instance for the `peak.yaml` parser. `PACK_TOPO` is gone: Topo is on when it's installed. Packs get the code folder as `ctx.codeDir` (local only).

Added:

- **Settings** has an overview and a page per area: Look, Layout, Notifications, Writes, Keys, Panes, Work, Agents, Packs and About (#184). Find any setting by name on the overview or in the palette, and see what you changed from the default, there and on each area. Each pack's settings have one page, `/settings/packs/<id>`, and `/packs` links to it. Look and Layout save and reset apart.
- **Dropdowns** have their own chevron, a hover and room for long text; where the browser allows it (Chrome and Edge), the open list is a panel in the theme with the picked option marked.

## 0.3.0 (2026-10-27)

Breaking:

- **Topo**: Atlas is now Topo (`/topo`; `/atlas` redirects; `PACK_TOPO=off`, `PACK_ATLAS` still read) (#148). The catalog is `peak.yaml` from [bergaaberg/peak](https://github.com/bergaaberg/peak) (#128); `range.yaml`, its old name, is no longer read, so rename the file. The format is the same (#138).
- **Avatar**: the avatar left core for dovre-packs (#130). Add it with `pnpm packs add avatar`.

Added:

- **Pull requests**: review a PR yourself: comment on lines and ranges, then post as Comment, Approve or Request changes, starting from the agent's draft if you like (#106). Reply to and resolve threads; `c` comments on a line, `v` marks a file viewed. List views, filters and sorts (Needs me, Open threads, CI failing, …), kept per viewer (#157). An agent's review draft shows its comments at their lines in the diff, editable in place (#160).
- **Diffs**: `/code/<checkout>/diff` shows a checkout's own changes: uncommitted (untracked files too), a branch against a ref, or one commit; an agent session links to its checkout's diff. Changed words are marked in every diff, and a local diff can be read side by side. `/compare` diffs two pasted texts, or two JSON documents with keys sorted. Local only (#105).
- **Dependabot**: a Dependabot tab combines a repo's bumps into one PR, merges green combined PRs at once, and adds groups to `dependabot.yml`; lockfiles made again in local mode, Python and .NET included (#108).
- **Storybook**: a PR's stories before and after, side by side, from the Storybook CI publishes, or built here when CI publishes none (local only) (#160, #166).
- **Stats**: packs add panels; Settings chooses what Stats shows, in what order, over 14 or 28 days or 4, 12 or 26 weeks (#93, #142).
- **Packs**: ingest routes, token-checked POSTs from apps into a pack (#109); packs list their own write kinds (#104); MCP tools for agent turns over `POST /mcp`, each turn with its own token, in Claude Code, Codex, omp, agy and terminals (#153, #172); `.pack.json` on add and `pnpm packs outdated / update / track`, with the Packs page updating a copied pack locally (#152); `span.actions` slot (#165); packs read the forge and give the starting page a picture (#130); a test kit for packs (#130).
- **Bulk actions**: tick several waiting deploy runs or issues and act on them at once; Settings chooses which writes take one click (#104).
- **Look**: three more themes, Birch, Polar and Ember (#95); font, text size and line height under Look and layout (#183).
- **Keys**: Settings → Keys sets how far j/k scroll and which shortcut groups are on (#87); `a` adds to My list, with details in one form (#86).
- **Bino**: keyboard-first chat (Enter sends, ↑ last message, `g b`) (#85); stop an answer mid-way (#119); an assistant icon instead of the avatar (#131).
- **Self-host**: `PUBLIC_ORIGIN` behind a sign-in proxy, and a server recipe with Docker, systemd and Caddy (#74, #99). `sh scripts/docker.sh` sets up Colima on a Mac (#101).
- **Bridge**: `dovre bridge logout` stops, revokes the sign-in and forgets it.

Fixes:

- An allowed agent call that's refused again says why (#163); Claude Code turns are told to keep work inside the repo.
- A `.cmd` shim that runs a program (pnpm 12) starts as that program on Windows (#168).
- Charts are readable on a phone (#149, #150); settings forms line up (#155); Look and layout saves as you change it (#146); a refused button in the demo explains itself (#90).

## 0.2.1 (2026-10-26)

- **Hosted teams**: each person's GitHub writes use their own token and name them (#57, #59); each person sees only the machines they paired (#79).
- **Hosted hub**: live pages over hibernatable WebSockets (#56), table export at `GET /export` (#61) and storage size at `GET /size` (#80).
- **Bridge**: machines sign in with issuer JWTs, several per hub (#76); `dovre bridge login|run|install|uninstall|status|restart` and `dovre version` (#77, #78).
- **Issues pack**: `/tracker`, Today needs and verified row actions, and starting an agent session on an issue (#43–#46, #73).
- **Core**: Teams and Data left core for instance packs (#66, #71); a pack whose `available()` says no is off before it mounts (#70).
- **Fixes**: a Confirm in an item's trail opens as a popover (#81); chart day labels never touch (#82); theme-coloured browser bar (#63); steady tab bar on Android Chrome (#53).

## 0.2.0 (2026-10-25)

- **Pluggable Packs (`PACK_API = 1`)**: Modular architecture (`src/packs/`) with core packs (`agents`, `assistant`, `avatar`, `terminal`, `docker`), instance scaffolding (`pnpm instance new`, `pnpm instance provision`), and pre-built packs CLI (`pnpm packs add`, `pnpm packs new`, `pnpm packs list`).
- **Multi-Harness Agents**: First-class session discovery, headless turns, and per-harness compartmentalization (`AGENT_HARNESSES`) across Claude Code (`claude`), OpenAI Codex (`codex`), Oh My Pi (`omp`), GitHub Copilot CLI (`copilot`), and Antigravity (`agy`).
- **Assistant & Repo Atlas (`assistant` pack)**: Scoped SQLite/D1 memory via [`memlet`](https://github.com/bergaaberg/memlet), `range.yaml` repository catalog (`/atlas`), and configurable routes (`api-key`, `cf-gateway`, `openrouter`, or local CLI seats).
- **Dual Topology & Mac Bridge**: Run strictly local (`127.0.0.1:4848`) or hosted on Cloudflare Workers + D1 + Durable Objects behind Cloudflare Access with an outbound HMAC-signed Mac Bridge (`pnpm bridge`).
- **Plug-and-Play Onboarding**: Interactive `/setup` for GitHub CLI web device login or token setup, automatic owner discovery, and 1-command Cloudflare D1 + Worker provisioning (`pnpm instance provision`).
