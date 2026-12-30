import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installedAgents, rexBridge } from "../src/bridge/rex.ts";

test("the Rex bridge only launches a fixed agent in an approved, registered worktree and resumes that pane", async (t) => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "dovre-rex-")));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "repo");
  const tree = join(root, "linked worktree");
  const foreign = join(parent, "unrelated");
  await Promise.all([mkdir(join(root, ".git"), { recursive: true }), mkdir(tree, { recursive: true }), mkdir(foreign)]);
  await writeFile(join(root, ".git", "config"), '[remote "origin"]\n url = https://github.com/owner/repo.git\n');

  const calls: string[][] = [];
  let label = "";
  const pane = "block:12345678-1234-1234-1234-123456789abc";
  const bridge = rexBridge({ codeDir: parent, owners: "owner", session: "Hurven", run: async (bin, args) => {
    calls.push([bin, ...args]);
    if (bin === "git") {
      if (args[0] === "config") return "https://github.com/owner/repo.git\n";
      if (args[0] === "rev-parse") return join(root, ".git");
      return [`worktree ${root}\0branch refs/heads/main\0\0`, `worktree ${tree}\0branch refs/heads/feat/42\0\0`].join("");
    }
    switch (args[5]) {
      case "ls": return JSON.stringify({ sessions: [{ session_id: "s1", label: "Hurven" }] });
      case "block":
        return args[6] === "inspect"
          ? JSON.stringify({ block: { label, block_id: pane }, session_id: "s1" })
          : JSON.stringify({ blocks: label ? [{ label, block_id: pane }] : [] });
      case "run":
        label = args[args.indexOf("--label") + 1]!;
        return JSON.stringify({ block_ids: [pane] });
      case "focus": return "";
    }
    throw new Error("Unexpected command");
  }});

  const task = { op: "rex.launch", repo: "owner/repo", number: 42, worktree: tree, agent: "agy", title: "A title", body: "A body `with shell syntax`." };
  assert.deepEqual(await bridge({ op: "rex.worktrees", repo: task.repo }), [{ path: root, branch: "main" }, { path: tree, branch: "feat/42" }]);
  await assert.rejects(bridge({ ...task, repo: "other/repo" }), /no approved checkout/);
  await assert.rejects(bridge({ ...task, op: "rex.run" }), /Unknown Rex operation/);
  await assert.rejects(bridge({ ...task, worktree: foreign }), /registered to this repository/);
  await assert.rejects(bridge({ ...task, agent: "bash" }), /supported agent/);

  assert.deepEqual(await bridge(task), { pane, branch: "feat/42" });
  const launch = calls.find((call) => call[0] === "rex" && call[6] === "run")!;
  assert.equal(launch[launch.indexOf("-c") + 1], tree);
  const argv = launch.slice(launch.indexOf("--") + 1);
  assert.deepEqual(argv.slice(0, 2), ["agy", "--prompt-interactive"]);
  assert.ok(argv[2]!.endsWith(task.body));
  assert.deepEqual(await bridge({ op: "rex.focus", repo: task.repo, number: 42, pane }), { pane });
  assert.deepEqual(await bridge(task), { pane });
  assert.equal(calls.filter((call) => call[0] === "rex" && call[6] === "run").length, 1);
});

test("Rex activity uses the live process and its native report, then rechecks the exact pane on resume", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dovre-rex-activity-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  await mkdir(cwd);
  const session = "session:12345678-1234-1234-1234-123456789abc";
  const pane = "block:12345678-1234-1234-1234-123456789abc";
  const block = { label: "shell", block_id: pane, creator_name: "com.superlogical.terminal", placement: "placed" };
  let harness = "codex";
  let state = "working";
  let owner = 10;
  let live = true;
  let broken = false;
  let lost = false;
  let focused = "";
  let selected = "";
  const client = "client:12345678-1234-1234-1234-123456789abc";
  const bridge = rexBridge({ codeDir: root, owners: "owner", session, run: async (bin, args) => {
    if (bin === "git") return "https://github.com/owner/repo.git";
    if (args[5] === "ls") return JSON.stringify({ sessions: [{ session_id: session }] });
    if (args[5] === "focus") { focused = args[7]!; return ""; }
    if (args[5] === "client") return JSON.stringify({ clients: [
      { client_id: client, connection_state: "connected", info: { kind: "app", platform: "macos" } },
    ] });
    if (args[5] === `--client=${client}`) { selected = args.at(-1)!; return ""; }
    if (args[6] === "ls") return JSON.stringify({ blocks: [block] });
    if (args[6] === "inspect") return JSON.stringify({ session_id: session, block });
    if (broken && args.at(-1) === "process") throw new Error("Rex timed out");
    if (args.at(-1) === "process") return JSON.stringify({ foreground: { pid: 10, argv0: harness, name: live ? harness + (harness === "agy" ? ".123.old" : "") : "zsh", cwd: lost ? join(root, "deleted") : cwd }, last_exit: live ? null : {} });
    if (args.at(-1) === "program_status") return JSON.stringify({ records: [
      { app: harness === "agy" ? "antigravity" : harness, state, owner: { pid: owner, name: harness }, updated_at: "2026-11-27T20:00:00Z" },
    ] });
    throw new Error("Unexpected Rex command");
  }});
  assert.equal((await bridge.activity())[0]?.status, "busy");
  harness = "agy";
  state = "blocked";
  assert.equal((await bridge.activity())[0]?.status, "waiting");
  owner = 11;
  assert.equal((await bridge.activity())[0]?.status, "unknown");
  assert.equal(await bridge({ op: "rex.resume", pane, repo: "owner/other" }), null);
  assert.equal(focused, "");
  assert.deepEqual(await bridge({ op: "rex.resume", pane, repo: "owner/repo" }), { pane });
  assert.equal(focused, pane);
  assert.equal(selected, `session_id=${session}`);
  harness = "claude";
  owner = 10;
  assert.deepEqual(await bridge.activity(), []); // Existing bridge excludes Claude transcript sessions.
  assert.equal((await bridge.sessions())[0]?.harness, "claude");
  assert.equal((await bridge.sessions())[0]?.status, "waiting");
  broken = true;
  const unread: unknown[] = [];
  assert.deepEqual(await bridge.sessions((p) => unread.push(p)), []);
  assert.deepEqual([...unread], [{ pane, label: "shell" }], "a pane that can't be read is told of, not left out");
  assert.deepEqual(await bridge.activity(), [], "one bad pane still doesn't fail the bridge's list");
  broken = false;
  lost = true;
  unread.length = 0;
  assert.deepEqual(await bridge.sessions((p) => unread.push(p)), []);
  assert.deepEqual([...unread], [{ pane, label: "shell" }], "an agent whose folder was deleted is still there");
  assert.equal(await bridge({ op: "rex.resume", pane, repo: "owner/repo" }), null);
  lost = false;
  live = false;
  unread.length = 0;
  assert.deepEqual(await bridge.sessions((p) => unread.push(p)), []);
  assert.deepEqual([...unread], [], "an agent that ended is gone, and was read");
  assert.deepEqual(await bridge.activity(), []);
  assert.equal(await bridge({ op: "rex.resume", pane, repo: "owner/repo" }), null);
});

test("canary launches normal interactive programs and reuses only a live matching pane", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "dovre-interactive-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, "repo");
  await mkdir(join(cwd, ".git"), { recursive: true });
  const origin = "https://github.com/owner/repo.git";
  await writeFile(join(cwd, ".git/config"), '[remote "origin"]\n url = ' + origin + '\n');
  const repo = "owner/repo";
  const pane = "block:12345678-1234-1234-1234-123456789abc";
  const session = "session:12345678-1234-1234-1234-123456789abc";
  const block = { block_id: pane, label: "", creator_name: "com.superlogical.terminal", placement: "placed" };
  let active = true;
  const launches: string[][] = [];
  const bridge = rexBridge({ codeDir: dir, owners: "owner", session, client: "desktop", run: async (bin, args) => {
    if (args[5] === "--client=desktop") throw new Error("Remote Control disabled");
    if (bin === "git") return args[0] === "config" ? origin : "worktree " + cwd + "\0branch refs/heads/test\0\0";
    if (args[5] === "ls") return JSON.stringify({ sessions: [{ session_id: session }] });
    if (args[6] === "ls") return JSON.stringify({ blocks: [block] });
    if (args[6] === "inspect") return JSON.stringify({ block, session_id: session });
    if (args.at(-1) === "process") return JSON.stringify({ foreground: { name: "claude", cwd, pid: 17 }, last_exit: active ? null : {} });
    if (args[5] === "run") {
      assert.equal(args[args.indexOf("-c") + 1], cwd);
      assert.ok(args.includes("--shell=none"));
      block.label = args[args.indexOf("--label") + 1];
      launches.push(args.slice(args.indexOf("--") + 1));
      return JSON.stringify({ block_ids: [pane] });
    }
    return "{}";
  }});
  const start = { kind: "session", agent: "claude" } as const;
  await bridge.interactive(repo, cwd, start);
  await bridge.interactive(repo, cwd, start);
  assert.deepEqual(launches, [["claude"]]);
  active = false;
  await assert.rejects(bridge.interactive(repo, cwd, start), /Session changed/);
  await assert.rejects(bridge.interactive(repo, dir, start), /Checkout unavailable/);
  await bridge.interactive(repo, cwd, { kind: "issue", number: 3, agent: "agy" });
  assert.deepEqual(launches[1].slice(0, 2), ["agy", "--prompt-interactive"]);
  assert.match(launches[1][2], /owner\/repo\/issues\/3/);
  const head = "a".repeat(40);
  await bridge.interactive(repo, cwd, { kind: "review", number: 4, head, agent: "codex" });
  assert.equal(launches[2][0], "codex");
  assert.ok(launches[2][1].includes("owner/repo/pull/4 at head " + head));
});

test("the bridge works for another code host, and with Windows programs", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "dovre-rex-host-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, "shop");
  await mkdir(join(cwd, ".git"), { recursive: true });
  let origin = "https://acme.ghe.com/ACME/shop.git";
  await writeFile(join(cwd, ".git/config"), '[remote "origin"]\n url = ' + origin + '\n');
  const repo = "acme/shop";
  const pane = "block:12345678-1234-1234-1234-123456789abc";
  const session = "session:12345678-1234-1234-1234-123456789abc";
  const client = "client:12345678-1234-1234-1234-123456789abc";
  const block = { block_id: pane, label: "", creator_name: "com.superlogical.terminal", placement: "placed" };
  let selected = "";
  let env: string[] = [];
  const launches: string[][] = [];
  const run = async (bin: "git" | "rex", args: string[]) => {
    if (bin === "git") return args[0] === "config" ? origin + "\n" : "worktree " + cwd + "\0branch refs/heads/main\0\0";
    if (args[5] === "ls") return JSON.stringify({ sessions: [{ session_id: session, label: "work" }] });
    if (args[5] === "client") return JSON.stringify({ clients: [{ client_id: client, connection_state: "connected", info: { kind: "app", platform: "windows" } }] });
    if (args[5] === `--client=${client}`) { selected = args.at(-1)!; return ""; }
    if (args[6] === "ls") return JSON.stringify({ blocks: block.label ? [block] : [] });
    if (args[6] === "inspect") return JSON.stringify({ block, session_id: session });
    if (args.at(-1) === "process") return JSON.stringify({ foreground: { name: "claude.exe", cwd, pid: 17 }, last_exit: null });
    if (args.at(-1) === "program_status") return JSON.stringify({ records: [{ app: "claude", state: "working", owner: { pid: 17, name: "claude.exe" } }] });
    if (args[5] === "run") {
      block.label = args[args.indexOf("--label") + 1]!;
      launches.push(args.slice(args.indexOf("--") + 1));
      env = args.filter((_, i) => args[i - 1] === "--env");
      return JSON.stringify({ block_ids: [pane] });
    }
    return "{}";
  };
  const bridge = rexBridge({ codeDir: dir, owners: "ACME", host: "acme.ghe.com", session: "work", run });
  await bridge.interactive(repo, cwd, { kind: "issue", number: 3, agent: "claude" });
  assert.match(launches[0]![1]!, /https:\/\/acme\.ghe\.com\/acme\/shop\/issues\/3\b/);
  assert.equal(selected, `session_id=${session}`, "the Windows app comes to the front");
  assert.deepEqual([await bridge.choices(), await bridge.allPanes()], [[{ id: session, label: "work" }], [{ label: block.label, session: { id: session, label: "work" } }]]);
  let wanted = [session, "old name"];
  const chosen = rexBridge({ codeDir: dir, owners: "ACME", host: "acme.ghe.com", session: () => wanted, run });
  assert.equal((await chosen.sessions()).length, 1, "renamed, it's found by its id");
  wanted = ["session:gone", "work"];
  assert.equal((await chosen.sessions()).length, 1, "made again, by its name");
  wanted = ["session:gone", "other"];
  await assert.rejects(chosen.sessions(), /must exist/);
  wanted = [];
  await assert.rejects(chosen.interactive(repo, cwd, { kind: "session", agent: "claude" }), /No Rex session is chosen/);
  const [seen] = await bridge.sessions();
  assert.deepEqual([seen?.harness, seen?.repo, seen?.status, seen?.rexLabel], ["claude", repo, "busy", block.label]);

  block.label = "";
  await bridge.interactive(repo, cwd, { kind: "task", id: "T-3", prompt: "Fix \"it\" & more", agent: "claude" });
  assert.deepEqual(launches[1], ["claude", "Fix \"it\" & more"]);
  assert.match(block.label, /^Dovre shop · task-T-3 · claude \[/);
  await bridge.interactive(repo, cwd, { kind: "task", id: "T-3", prompt: "again", agent: "claude" });
  assert.equal(launches.length, 2, "one pane a task");
  for (const bad of [{ id: "T 3; x", prompt: "a" }, { id: "T-3", prompt: "a\0b" }, { id: "T-3", prompt: "a".repeat(12_001) }]) {
    await assert.rejects(bridge.interactive(repo, cwd, { kind: "task", agent: "claude", ...bad }), /handed over/);
  }

  const tools = { url: "http://127.0.0.1:4850/mcp", keyFile: join(dir, "a key.json") };
  const withTools = async (agent: "claude" | "codex" | "agy") => {
    block.label = "";
    launches.length = 0;
    assert.equal(await bridge.interactive(repo, cwd, { kind: "task", id: "T-4", prompt: "Do it", agent, tools }), "opened");
    return launches[0]!;
  };
  assert.deepEqual(await withTools("claude"), ["claude", "Do it", "--mcp-config", tools.keyFile]);
  const codex = await withTools("codex");
  assert.deepEqual(codex.slice(0, 2), ["codex", "Do it"]);
  assert.ok(codex.includes(`mcp_servers.dovre.env={DOVRE_MCP_URL="${tools.url}"}`));
  assert.ok(codex.some((a) => a.startsWith("mcp_servers.dovre.args=") && JSON.parse(a.slice("mcp_servers.dovre.args=".length)).at(-1) === tools.keyFile));
  assert.deepEqual(await withTools("agy"), ["agy", "--prompt-interactive", "Do it"]);
  block.label = "";
  launches.length = 0;
  await bridge.interactive(repo, cwd, { kind: "task", id: "T-4", prompt: "Do it", agent: "claude", tools: { ...tools, cli: true } });
  assert.deepEqual(launches[0], ["claude", "Do it"], "its command says nothing of the tools");
  assert.deepEqual(env, [`DOVRE_MCP_URL=${tools.url}`, `DOVRE_MCP_TOKEN_FILE=${tools.keyFile}`]);

  const github = rexBridge({ codeDir: dir, owners: "ACME", session: "work", run });
  await assert.rejects(github.interactive(repo, cwd, { kind: "session", agent: "claude" }), /no approved checkout/);
  assert.deepEqual(await github.sessions(), []);
  for (origin of ["https://acme.ghe.com.evil.example/ACME/shop", "https://acmexghe.com/ACME/shop", "https://evil.example/acme.ghe.com/ACME/shop"]) {
    await assert.rejects(bridge.interactive(repo, cwd, { kind: "session", agent: "claude" }), /origin changed/, origin);
  }
});

test("only agents that can be started safely are offered", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dovre-agents-path-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await Promise.all([writeFile(join(dir, "claude.exe"), ""), writeFile(join(dir, "codex.cmd"), ""), writeFile(join(dir, "codex"), ""), mkdir(join(dir, "agy.exe"))]);
  assert.deepEqual(installedAgents(`Z:\\nowhere;${dir}`, "win32"), ["claude"], "a .cmd shim would run its text through cmd.exe");
  assert.deepEqual(installedAgents("", "win32"), []);
  if (process.platform !== "win32") assert.deepEqual(installedAgents(`/nowhere:${dir}`), ["codex"]);
});
