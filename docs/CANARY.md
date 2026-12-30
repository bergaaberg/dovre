# Workspace canary

This experiment runs alongside Dovre. By default it uses Northwind demo fixtures and a small fictional task board.
The demo reads no instance settings, pack code, credentials, local sessions or databases. The demo is read-only and stays fixed while the server is running.

## Try it

With the usual Node and pnpm dependencies installed, use Rust stable via rustup.

```sh
rustup target add --toolchain stable wasm32-unknown-unknown
pnpm canary
```

Open the private login link printed in the terminal. The server listens on 127.0.0.1 port 4849
and uses its own session cookie. Stop it with Ctrl+C. Restart after editing source files.

1. In **Now**, inspect the highest priority requests. **Today** shows the task plan and recent activity.
2. In **Packs**, choose Tasks, open the board and select a task.
3. Switch to **Terminal**. Run `dovre packs tasks show FJ-81`, then switch back to **Workspace**.
   The URL carries the selected command and mode, so browser history and reload work too.
4. Run `dovre help` for the catalog. This is a command interface for read operations only.
   Queries are visible in browser history. Never enter secrets.

The checkout CLI runs offline against the same fixtures. It accepts an optional `dovre` prefix.
The installed Go launcher and the existing pack management CLI are unchanged.

```sh
pnpm canary:cli now
pnpm canary:cli packs
pnpm canary:cli packs info prs
pnpm canary:cli packs tasks show FJ-82 --json
```

## Browse this checkout

Pass `--checkout` first to replace the demo with local Git history. Run from the Dovre repo
with a recent Git and at least one commit.

```sh
pnpm canary --checkout
pnpm canary:cli --checkout packs commits
pnpm canary:cli --checkout today --json
```

Now shows HEAD and recent changes. Today filters the same 30-commit window by local calendar
date. Press **g c** or use **Jump → Commits** to browse the timeline. In Terminal, enter
`packs commits` and pick a number, or use `packs commits show <12-character-hash>`.

The Node launcher runs a fixed Git log command once per invocation. It reads only commit
hashes, committer timestamps and subjects. Subjects can contain private information. Only
use this with a trusted local checkout and keep the login link private. Restart to refresh.
In this mode HTTP requests cannot select a repository or invoke Git. The Worker always uses the demo.

## Interactive agents in Rex

On a Mac with Rex running, choose an existing Rex session by unique name or ID. Use a trusted
GitHub checkout directly under `CODE_DIR` (defaults to the parent of the Dovre directory) or
a registered worktree under that folder. Export these variables in your shell.

```sh
export DOVRE_REX_SESSION='Your Rex session'
export REPO_OWNERS='your-github-owner'
pnpm canary --checkout --rex
```

- Press **g a** to browse Agents, select an agent and press **Start in Rex**. Existing live
  sessions for this repository in that Rex session appear in Now, with requests for input first.
  **Resume in Rex** rechecks the pane and focuses it. Closing the browser leaves the process
  running. Exited processes cannot be resumed. A matching live pane is reused on repeated starts.
- If `GITHUB_TOKEN` is set, the host reads recent open issues (**g i**) and pull requests (**g p**)
  from GitHub. Use a token with read access. The agent receives a numbered link and, for reviews,
  the checked head SHA. It needs its own access to read the issue or diff. A closed issue or
  changed PR head blocks a stale launch. Reload to review the new revision.
- Try `packs agents`, `packs issues show 42` or `packs prs list --limit 5` in Terminal.
  CLI reads also work, e.g. `pnpm canary:cli --checkout --rex packs agents --json`.
  Only the authenticated browser offers actions. The server refreshes session and
  GitHub snapshots every 30 seconds. Reload the page for updated results.
- `AGENT_HARNESSES` can limit the choices to a subset of `codex,claude,agy`. Install those
  programs on the Rex server's PATH. Set `DOVRE_REX_CLIENT` to select a specific Rex app client
  if multiple clients are connected. When app Remote Control is disabled, select the session
  in Rex to see the focused pane.

These are native interactive sessions with the agent's normal permissions. They start in this
checkout, including any local modifications. Dovre does not switch branches, create a worktree,
or publish a review. Review instructions ask the agent to leave files and GitHub untouched.
They do not provide isolation. Use the existing sandbox for autonomous or untrusted work.

The dedicated local POST checks origin and session, revalidates targets and logs outcomes
in the actions table in `dist/canary/rex.sqlite`. The bridge reads session metadata, without
capturing terminal output. The Worker and the other canary modes have no Rex action route.

## Work in Terminal

Run `packs tasks`, then enter a result number to open that task. Each response adds a block to
the scrollback. Numbers always address the newest block. Older links still open their records.
The prompt stays at the bottom while you scroll. A typo leaves your input and last result intact.

Up to 30 blocks stay in the current page. Reloading or switching modes discards those blocks.
The tab remembers up to 30 successful catalog commands for recall. Use `clear` to clear the screen
without deleting command history. The base command form and result links work without scripting.

### Limit a result

Enter `packs tasks list --limit 2` or, in checkout mode, `packs commits list --limit 5`.
Type `packs commits list --l` and press Tab to fill the flag. The limit accepts whole numbers
from 1 to 100, applied once across groups in display order. Inspecting a result keeps that
subset for Previous, Next, return and mode switching. Omit the limit to see the full pack.

```sh
pnpm canary:cli --checkout packs commits list --limit 5 --json
```

## Tasks on your own machine

There, Workspace draws the Tasks page itself (`src/canary/tasks/app.ts`, and `page/` beside it), in place of
the list and the board. Terminal, the CLI, a hosted Dovre and a task's own page have the blocks.

- One line adds a task: `bug: Login fails #web !high fri`. A chip shows each thing that was read, and a press
  on it turns it back into words. Shift+Enter adds notes, and lines that start with `-` become subtasks.
- The ridge is the next two weeks. Drop a task on a day to date it, or press a day to see only that one.
- **Needs you** is worked out from what's late, due today or handed back by an agent. Moving a task out of it
  takes away the date that put it there.
- Everything can be undone except starting an agent. An undo is a new write: it's logged, and it's refused when
  someone has changed the same thing since. Delete marks a task as dropped.
- With single keys on, `n` is a new task, `/` finds, `j` and `k` move, `s` opens the subtasks, `p` changes the
  priority, `d` is done, `x` ticks several, `b` is the board and `z` undoes. Ctrl K still searches all of Dovre.

### An agent reports back

An agent started on a task gets a few tools from Dovre, over MCP at `POST /mcp` on this machine
(`src/canary/agent-tools.ts`). A hosted Dovre doesn't have them.

- `tasks_claim` says it has taken the task, and gives it all of the text. `tasks_handoff` hands it back with a
  summary, whether it's done, and a pull request in the task's repo. The task then waits under **Needs you**. Only
  a person closes it.
- It can also list, search and open tasks, but never a private one, not even yours.
- Each run has its own key, which can write to that run's task only. It stops working when the task is handed
  back, when the session closes, or when another run starts. Dovre keeps its hash (`src/canary/run-keys.ts`).
- The key is in a file in `run-keys` beside the database, and Dovre deletes the file when the key is first used.
  It's never in the command or the environment, since Rex saves both. A program running as you could still read
  the file before that, or the agent's memory after. With the key it could read your shared tasks and hand back
  that one task.
- The log says which tool was called and for which task, never what was sent or answered.

Claude Code and Codex get the tools. Agy can't be given a server for one session, so it's asked to say what it
did where it runs. The same goes for a Claude Code whose company settings leave out servers they don't list: it
warns that the server is blocked, and the task stays with the agent until its session closes.

On such a machine an instance can give its agents a command instead: `rex.toolsCli` in `startLocal`. It's run as
`<command> <tool> --<argument> <value>`, and calls the same address (`DOVRE_MCP_URL`) with the same key, from the
file `DOVRE_MCP_TOKEN_FILE`. All agents can use it. The key's file then lasts as long as the run.

## Inspect a record

Open a task, session, deployment or pull request. Wide screens keep the related records beside the
detail. Phones show the detail with a return link. **Previous** and **Next** follow the records in
the source view, so Today can take you from a task to a pull request. A direct command starts in
the owning pack. Use the return link or Escape to focus the selected row again.

Mode switches preserve this context through the optional `from` query parameter. It must name a
catalog view containing the selected record. The CLI and JSON view are independent of this hint.

## On a phone

At widths up to 760 pixels the bottom bar has Now, Today, Jump, Packs and a mode switch.
Tap **Jump** to go straight to a pack. Tap the search field to find an individual record or command.
The search icon at the top opens the keyboard immediately.

A workspace record opens in a bottom sheet. Previous and Next change records within the sheet.
Swipe down from its heading, tap the backdrop or tap the close button to return to the selected
row. **Open in Terminal** carries the record and its source into Terminal. Use **Workspace** in
the bottom bar to return to the latest command’s visual view.

## Keyboard navigation

Open the **?** menu for shortcuts or to disable single-key shortcuts in this browser.
The terminal prompt accepts normal typing. Press Escape to leave it before using single keys.

| Keys | Action |
| --- | --- |
| ⌘ K or Ctrl K | Search all pages, records and commands. Use arrows and Enter to open a result in the current mode. |
| Ctrl . | Switch modes on the same record |
| / | Open search in Workspace or focus the Terminal prompt |
| j / k, Enter | Focus the next or previous link in the main view, then open it |
| [ / ] or Shift K / Shift J | Previous or next record outside text fields |
| g then h / y / x | Now, Today or Packs |
| g then a / p / d / t | Agents, Pull requests, Deploys or Tasks |
| ↑ / ↓ in Terminal | Recall recent valid commands in this tab or restore the unfinished line |
| Tab in Terminal | Complete a prefix or show matches. Use arrows to select, Enter to fill and Enter again to run. |
| Ctrl L / Ctrl U | Clear the screen / clear the input while the prompt has focus |
| Escape | Dismiss a dialog, cancel a jump, leave the prompt or return from a record |

## How the pieces fit

- `src/canary/pack.ts` defines the private `CanaryPack` data model. Give each pack an ID,
  name, icon, description and entries with unique IDs. Choose a list, board or timeline layout
  and optionally a single-letter jump shortcut. The workspace builder generates the directory,
  previews, detail views, navigation and command help. Its callback composes Now and Today from
  those views. See `checkout.ts` for one pack and `model.ts` for the multi-pack demo.
  Invalid IDs, conflicting shortcuts and oversized catalogs fail at startup.
- `resolve.rs` matches commands against route schemas, including `show <id>` and
  `list --limit <limit>`. Rust validates argument syntax. The host checks record membership
  in this workspace and slices lists per request. It rejects multiline input and caps commands
  at 256 characters. The 8 KiB Wasm buffer holds the input and route schemas. The host still
  builds the record catalog and renders the complete search palette at startup or page load.
- The CLI, local Hono server and Worker test use the same precompiled module.
  `GET /api/view?q=packs+tasks` with the canary cookie returns the same view as the CLI's JSON.
  Both browser modes are server-rendered. No browser Wasm, shell execution or model calls are needed.
- These adapters are private to the canary. They do not change PACK_API. Connecting hosted packs
  would require per-viewer discovery, stable command schemas, freshness and authorization checks.
  The demo catalog must never be shared between real users.

## Verify

```sh
pnpm check
pnpm canary:test
pnpm canary:worker-test
```

The normal gate needs no Rust installation. The second command builds both Rust targets and checks
command parity. The third needs a recent `workerd` on PATH or an absolute executable path in
`WORKERD`. It bundles a local test Worker with esbuild and exercises the precompiled module inside
workerd without listening on a socket or publishing anything. Generated files live in dist/canary.
The CLI rebuilds the Wasm file if the Rust source is newer.
