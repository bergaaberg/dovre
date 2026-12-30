/** What an agent can do with the key of the run it was started in, in the real local app with a stand-in for Rex. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { InteractiveTask } from "../src/bridge/rex.ts";
import type { AgentBridge } from "../src/canary/local-agents.ts";
import { createLocalWorkspace, type LocalOptions } from "../src/canary/local.ts";
import type { CommandEngine } from "../src/canary/resolve.ts";
import { createTasksStore } from "../src/canary/tasks.ts";
import { recentActions } from "../src/actions/deploys.ts";
import { forward, targetOf } from "../src/mcp-stdio.ts";
import type { Session } from "../src/sources/claude.ts";

const ORIGIN = "http://127.0.0.1:4998";
const fake = ((_routes: string[], q: string) => q) as unknown as CommandEngine;
const PR = "https://acme.ghe.com/acme/shop/pull/12";
/** Reading goes through the commands, which take the Rust-built engine. */
const built = existsSync("dist/canary/resolve.wasm");
type Handed = Extract<InteractiveTask, { kind: "task" }>;

async function begin(t: TestContext, more: Partial<LocalOptions> = {}, toolsCli?: string) {
  const dir = mkdtempSync(join(tmpdir(), "dovre-agent-tools-"));
  const codeDir = join(dir, "code");
  mkdirSync(join(codeDir, "shop", ".git"), { recursive: true });
  writeFileSync(join(codeDir, "shop", ".git", "config"), '[remote "origin"]\n\turl = https://acme.ghe.com/acme/shop.git\n');
  const clock = { at: Date.parse("2026-12-30T10:00:00Z") };
  const opened: Handed[] = [];
  const panes: Session[] = [];
  const lines: string[] = [];
  const bridge: AgentBridge & { down: boolean; meanwhile?: () => Promise<unknown> } = {
    down: false,
    choices: async () => [{ id: "session:1", label: "work" }],
    allPanes: async () => panes.map((p) => ({ label: p.rexLabel!, session: { id: "session:1", label: "work" } })),
    sessions: async () => {
      const seen = [...panes];
      await bridge.meanwhile?.();
      return seen;
    },
    interactive: async (repo, _cwd, task) => {
      if (bridge.down) throw new Error("Rex did not answer.");
      assert.ok(task.kind === "task");
      const rexLabel = `Dovre shop · task-${task.id} · ${task.agent} [0123456789ab]`;
      if (panes.some((p) => p.rexLabel === rexLabel)) return "resumed";
      opened.push(task);
      const id = `00000000-0000-0000-0000-00000000000${opened.length}`;
      panes.push({ sessionId: id, rexPane: `block:${id}`, rexLabel, kind: "rex", live: true, harness: task.agent, repo, status: "busy", title: "x", prs: [], subagentsRunning: 0 });
      return "opened";
    },
  };
  const open = () => createLocalWorkspace({
    packs: [], owners: "acme", forgeHost: "acme.ghe.com", codeDir, token: "secret", port: 4998, engine: fake, dbPath: join(dir, "data", "d.sqlite"),
    rex: { agents: ["claude", "codex", "agy"], bridge, toolsCli }, now: () => clock.at, log: (l) => lines.push(l), ...more,
  });
  let d = await open();
  await d.fetch(new Request(`${ORIGIN}/act`, {
    method: "POST", headers: { cookie: "dovre_canary=secret", origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ command: "packs agents", actionId: "rex-session", op: "agents.session", version: "session", field_session: "session:1" }),
  }));
  const all = [d];
  t.after(() => {
    for (const x of all) (x.db as unknown as { close?: () => void }).close?.();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows, while the database is open */ }
  });
  const store = () => createTasksStore(d.db, { now: () => clock.at });
  const post = (key: string | undefined, body: unknown, headers: Record<string, string> = {}, url = `${ORIGIN}/mcp`) =>
    d.fetch(new Request(url, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  const rpc = async (key: string, method: string, params?: unknown) => (await (await post(key, { jsonrpc: "2.0", id: 1, method, params })).json()) as any;
  return {
    dir, clock, opened, panes, lines, bridge, store, post, rpc,
    get d() { return d; },
    async restart() { d = await open(); all.push(d); },
    /** Presses Start, and reads the key as the agent would. */
    async start(id: number, harness = "claude"): Promise<{ key: string; file: string; said: string }> {
      const command = `packs tasks show T-${id}`;
      await d.host.refresh("tasks");
      const a = d.host.current().get(command)?.actions?.find((x) => x.op === "tasks.start_agent");
      if (!a) return { key: "", file: "", said: "not offered" };
      const before = opened.length;
      const res = await d.fetch(new Request(`${ORIGIN}/act`, {
        method: "POST", headers: { cookie: "dovre_canary=secret", origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ command, actionId: a.id, op: a.op, version: a.version, field_harness: harness }),
      }));
      const file = opened[before]?.tools?.keyFile ?? "";
      const text = file ? readFileSync(file, "utf8") : "";
      return { key: /dvr_[\w-]+/.exec(text)?.[0] ?? "", file, said: new URL(res.headers.get("location")!, ORIGIN).searchParams.get("msg") ?? "" };
    },
    async call(key: string, name: string, args: unknown = {}): Promise<{ text: string; bad: boolean }> {
      const res = await rpc(key, "tools/call", { name, arguments: args });
      return res.error ? { text: res.error.message, bad: true } : { text: res.result.content[0].text, bad: res.result.isError };
    },
    settle: async () => { await d.host.refresh("agents"); await d.host.refresh("tasks"); },
    page: async (q: string) => (await d.fetch(new Request(`${ORIGIN}/?q=${encodeURIComponent(q)}`, { headers: { cookie: "dovre_canary=secret" } }))).text(),
  };
}

const task = (title: string, more = {}) => ({ title, status: "next" as const, repo: "acme/shop", ...more });

test("all the way: started, taken, handed back with a pull request, and the task's page shows it", async (t) => {
  const h = await begin(t);
  await h.store().create(task("Mend the till", { notes: `It sticks\n${"long ".repeat(2000)}the end` }), "local");
  const { key, file } = await h.start(1);
  assert.match(h.opened[0]!.prompt, /tasks_claim with id "T-1"[^]*If you don't have those two tools, do the task anyway/);
  assert.ok(key && !JSON.stringify(h.opened).includes(key), "only the file's name goes to Rex");
  assert.equal((await h.rpc(key, "initialize", { protocolVersion: "2025-03-26" })).result.protocolVersion, "2025-03-26");
  assert.ok(!existsSync(file), "the file is gone once it's read");

  const claimed = await h.call(key, "tasks_claim", { id: "T-1" });
  assert.match(claimed.text, /T-1 is yours[^]*It sticks\n[^]*the end\n/, "all of it, also what the prompt had no room for");
  assert.equal((await h.store().getRun(1))!.status, "running");
  assert.ok(!(await h.call(key, "tasks_claim", { id: "T-1" })).bad, "asking again does no harm");

  await h.restart();
  const back = await h.call(key, "tasks_handoff", { id: "T-1", summary: "New spring.\nThe drawer is left.", done: false, pr: `${PR}/` });
  assert.ok(!back.bad, back.text);
  const run = (await h.store().getRun(1))!;
  assert.deepEqual([run.status, run.pr], ["handed-off", PR]);
  assert.equal((await h.store().get(1, "local"))!.status, "doing", "it's a person who closes it");
  const page = await h.page("packs tasks show T-1");
  assert.match(page, /claude handed it back, not finished: New spring\. The drawer is left\./);
  assert.match(page, /<a[^>]*href="https:\/\/acme\.ghe\.com\/acme\/shop\/pull\/12"[^>]*>[^]{0,40}#12/);
  const app = await h.d.fetch(new Request(`${ORIGIN}/call/tasks/list`, { method: "POST", headers: { cookie: "dovre_canary=secret", origin: ORIGIN, "content-type": "application/json" }, body: "{}" }));
  assert.match(await app.text(), /"is":"back","by":"claude"[^}]*pull\/12/);

  assert.equal((await h.post(key, { jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 401, "handing it back is the last thing it does");
  h.panes.length = 0;
  h.clock.at += 200_000;
  await h.settle();
  assert.equal((await h.store().getRun(1))!.status, "handed-off", "closing the session doesn't take it off the list");
  const log = (await recentActions(h.d.db)).filter((a) => a.kind === "agents.tool");
  assert.deepEqual(log.map((a) => [a.target, a.detail, a.ok]), [["tasks_handoff #1", "from claude on #1", 1], ["tasks_claim #1", "from claude on #1", 1], ["tasks_claim #1", "from claude on #1", 1]]);
  assert.doesNotMatch(JSON.stringify([log, h.lines]), /spring|dvr_/);
});

test("the task says it's taken once, also when its session was seen first", async (t) => {
  const h = await begin(t);
  await h.store().create(task("One"), "local");
  const { key } = await h.start(1);
  await h.settle();
  assert.equal((await h.store().getRun(1))!.status, "running");
  for (let i = 0; i < 2; i++) assert.ok(!(await h.call(key, "tasks_claim", { id: "T-1" })).bad);
  assert.equal((await h.store().list("local")).activity.filter((e) => e.text === "claude took it").length, 1);
});

test("the address answers only an agent on this machine, with a key that's right", async (t) => {
  const h = await begin(t);
  await h.store().create(task("One"), "local");
  const { key } = await h.start(1);
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  assert.equal((await h.post(key, list)).status, 200);
  assert.equal((await h.post(key, list, { origin: ORIGIN })).status, 403, "a page can't, not even Dovre's own");
  assert.equal((await h.post(key, list, {}, "http://evil.example/mcp")).status, 404);
  assert.equal((await h.d.fetch(new Request(`${ORIGIN}/mcp`, { headers: { authorization: `Bearer ${key}` } }))).status, 405);
  for (const wrong of [undefined, "secret", key.slice(0, -1) + (key.endsWith("A") ? "B" : "A"), `dvr_${"0".repeat(16)}_${"a".repeat(43)}`]) assert.equal((await h.post(wrong, list)).status, 401, wrong);
  assert.equal((await h.post(undefined, list, { cookie: "dovre_canary=secret" })).status, 401);
  assert.equal((await h.post(key, "{")).status, 400);
  assert.equal((await h.post(key, `"${"x".repeat(70_000)}"`)).status, 413);
  assert.equal((await h.post(key, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal((await h.d.fetch(new Request(`${ORIGIN}/?q=now`, { headers: { authorization: `Bearer ${key}` } }))).status, 404, "the key opens no page");
  assert.ok(!(await h.d.db.prepare("SELECT * FROM tasks_run_keys").all()).results.some((r) => JSON.stringify(r).includes(key.slice(21))), "Dovre has its hash");

  const none = await begin(t, { rex: undefined });
  assert.equal((await none.post(key, list)).status, 404, "without agents there's nothing there");
});

test("an agent writes to its own task only, and never sees a private one", { skip: !built }, async (t) => {
  const h = await begin(t, { engine: undefined });
  await h.store().create(task("Mine to do"), "local");
  await h.store().create(task("Another"), "local");
  await h.store().create(task("Secret surprise", { private: true }), "local");
  await h.store().setAfter(1, 3, true, "local");
  await h.store().log(1, "Taken out of", "local", 3);
  const { key } = await h.start(1);
  for (const id of ["T-2", "T-3", "T-99", "", null]) {
    assert.ok((await h.call(key, "tasks_claim", { id })).bad, String(id));
    assert.ok((await h.call(key, "tasks_handoff", { id, summary: "x", done: true })).bad, String(id));
  }
  assert.equal(await h.store().getRun(2), undefined);
  assert.match((await h.call(key, "dovre_tasks_show", { id: "T-2" })).text, /Another/);
  const hidden = await h.call(key, "dovre_tasks_show", { id: "T-3" });
  assert.deepEqual(hidden, await h.call(key, "dovre_tasks_show", { id: "T-99" }), "it doesn't say there is one");
  const own = await h.call(key, "dovre_tasks_show", { id: "T-1" });
  assert.match(own.text, /Mine to do/);
  assert.doesNotMatch(own.text, /Secret|T-3/);
});

test("it reads tasks through the pages' own commands, and can't write through them", { skip: !built }, async (t) => {
  const h = await begin(t, { engine: undefined });
  await h.store().create(task("Mend the till"), "local");
  await h.store().create(task("Secret surprise", { private: true }), "local");
  const { key } = await h.start(1);
  const names = (await h.rpc(key, "tools/list")).result.tools.map((x: { name: string }) => x.name);
  assert.deepEqual(names, ["tasks_claim", "tasks_handoff", "dovre_search", "dovre_tasks_show", "dovre_tasks_list", "dovre_tasks_board"]);
  for (const [name, args] of [["dovre_tasks_list", { limit: 5 }], ["dovre_tasks_board", {}], ["dovre_search", { query: "till" }]] as const) {
    const res = await h.call(key, name, args);
    assert.match(res.text, /Mend the till/, name);
    assert.doesNotMatch(res.text, /Secret/, name);
  }
  assert.doesNotMatch((await h.call(key, "dovre_search", { query: "secret surprise" })).text, /T-2/);
  for (const name of ["dovre_tasks_done", "dovre_tasks_start", "dovre_orient", "nope"]) assert.ok((await h.call(key, name, { id: "T-1" })).bad, name);
  assert.equal((await h.store().get(1, "local"))!.status, "doing");
});

test("a key ends with its session, and a new run's key takes the place of the old one", async (t) => {
  const h = await begin(t);
  await h.store().create(task("One"), "local");
  const first = await h.start(1);
  assert.equal((await h.start(1)).said, "not offered", "one run at a time");
  h.panes.length = 0;
  h.clock.at += 200_000;
  await h.settle();
  assert.equal((await h.store().getRun(1))!.status, "done");
  assert.equal((await h.post(first.key, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
  assert.ok(!existsSync(first.file), "nor is it left on disk unread");

  const second = await h.start(1);
  assert.equal((await h.post(first.key, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401, "two runs never have the same task");
  assert.ok(!(await h.call(second.key, "tasks_claim", { id: "T-1" })).bad);

  h.panes.length = 0;
  h.clock.at += 200_000;
  await h.settle();
  h.bridge.down = true;
  await h.start(1);
  assert.deepEqual(readdirSync(join(h.dir, "data", "run-keys")), [], "one that never started leaves nothing");
});

test("started again while its session is still open, the same agent can hand it back once more", async (t) => {
  const h = await begin(t);
  await h.store().create(task("One"), "local");
  const { key } = await h.start(1);
  await h.call(key, "tasks_handoff", { id: "T-1", summary: "Half of it", done: false });
  const again = await h.start(1);
  assert.match(again.said, /still has T-1 open/);
  assert.equal(h.opened.length, 1);
  assert.ok(!(await h.call(key, "tasks_handoff", { id: "T-1", summary: "The rest", done: true })).bad);
  assert.equal((await h.store().getRun(1))!.status, "handed-off");
});

test("handed back while Dovre looks at the sessions, it stays handed back", async (t) => {
  const h = await begin(t);
  await h.store().create(task("One"), "local");
  const { key } = await h.start(1);
  h.bridge.meanwhile = async () => {
    h.bridge.meanwhile = undefined;
    await h.call(key, "tasks_handoff", { id: "T-1", summary: "Done", done: true });
  };
  await h.settle();
  assert.equal((await h.store().getRun(1))!.status, "handed-off");
  const twice = await h.start(1).then(() => Promise.all([1, 2].map(() => h.call(key, "tasks_handoff", { id: "T-1", summary: "Twice", done: true }).catch(() => ({ bad: true })))));
  assert.equal(twice.filter((r) => !r.bad).length, 1, "and only once");
});

test("a hostile summary is text, and an address has to be a pull request in the task's repo", async (t) => {
  const h = await begin(t);
  await h.store().create(task("One"), "local");
  const { key } = await h.start(1);
  const send = (more: object) => h.call(key, "tasks_handoff", { id: "T-1", summary: "ok", done: true, ...more });
  for (const pr of [
    "javascript:alert(1)", "http://acme.ghe.com/acme/shop/pull/12", "https://evil.example/acme/shop/pull/12", "https://acme.ghe.com@evil.example/acme/shop/pull/12",
    "https://acme.ghe.com/acme/other/pull/12", "https://acme.ghe.com/acme/shop/issues/12", `${PR}?x=1`, `${PR}#"><script>`, `${PR}\nx`, 12, {},
  ]) assert.ok((await send({ pr })).bad, String(pr));
  for (const more of [{ summary: " \n " }, { summary: 4 }, { summary: "x".repeat(1001) }, { done: "yes" }, { done: undefined }]) assert.ok((await send(more)).bad, JSON.stringify(more).slice(0, 60));
  assert.notEqual((await h.store().getRun(1))!.status, "handed-off");

  const bad = `<script>alert(1)</script> <img src=x onerror=alert(2)> \u202e${"word ".repeat(150)}THE END`;
  assert.ok(!(await send({ summary: bad })).bad);
  const page = await h.page("packs tasks show T-1");
  assert.doesNotMatch(page, /<script>alert|<img src=x|\u202e/);
  assert.match(page, /THE END/, "a long one is all there");
});

test("Codex gets it through the stdio bridge, and an agent that can't be given a key isn't told of the tools", async (t) => {
  const h = await begin(t);
  await h.store().create(task("One"), "local");
  await h.store().create(task("Two"), "local");
  const { file } = await h.start(1, "codex");
  const target = targetOf({ DOVRE_MCP_URL: h.opened[0]!.tools!.url }, { tokenFile: file });
  assert.ok(target);
  const line = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tasks_claim", arguments: { id: "T-1" } } });
  assert.match((await forward(line, target, (url, init) => h.d.fetch(new Request(url, init))))!, /T-1 is yours/);
  await h.start(2, "agy");
  assert.equal(h.opened[1]!.tools, undefined);
  assert.doesNotMatch(h.opened[1]!.prompt, /tasks_/);
});

test("with an instance's own command every agent has the tools, and the key's file lasts as long as the run", async (t) => {
  const h = await begin(t, {}, "node my-cli.ts");
  for (const title of ["One", "Two"]) await h.store().create(task(title), "local");
  const { key, file } = await h.start(1);
  assert.equal(h.opened[0]!.tools!.cli, true);
  assert.match(h.opened[0]!.prompt, /Run `node my-cli\.ts tasks_claim --id T-1`[^]*tasks_handoff --id T-1 --done true/);
  assert.ok(!h.opened[0]!.prompt.includes(key));
  assert.ok(!(await h.call(key, "tasks_claim", { id: "T-1" })).bad);
  assert.equal(readFileSync(file, "utf8"), key, "it's read on every call");
  await h.restart();
  assert.ok(existsSync(file));
  assert.ok(!(await h.call(key, "tasks_handoff", { id: "T-1", summary: "Half", done: false })).bad);
  assert.ok(!existsSync(file), "and it goes with the run");

  await h.start(1);
  const next = readFileSync(file, "utf8");
  assert.notEqual(next, key, "started again in the same session, it's a new key in the same place");
  assert.equal((await h.post(key, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
  assert.ok(!(await h.call(next, "tasks_handoff", { id: "T-1", summary: "All", done: true })).bad);

  await h.start(2, "agy");
  assert.match(h.opened[1]!.prompt, /tasks_claim --id T-2/);
});
