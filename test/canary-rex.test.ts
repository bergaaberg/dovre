import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import type { InteractiveTask } from "../src/bridge/rex.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { rexDesk } from "../src/canary/rex.ts";
import { openDb } from "../src/db.ts";

const headers = { cookie: "dovre_canary=test", origin: "http://localhost" };
const repo = "owner/demo";
const head = "a".repeat(40);
const pane = "block:12345678-1234-1234-1234-123456789abc";
const id = pane.slice(6);

async function setup() {
  const db = openDb().DB;
  const tasks: InteractiveTask[] = [];
  const issue = { number: 4, title: "Fix the menu", state: "open" };
  const pr = { number: 5, title: "New filters", state: "open", head: { sha: head }, base: { repo: { full_name: repo } } };
  let active = true;
  const session = { harness: "claude" as const, repo, sessionId: id, live: true, status: "waiting", rexPane: pane, prs: [], subagentsRunning: 0 };
  const desk = await rexDesk({
    repo, db, owners: "owner", cwd: "/demo", log: "",
    bridge: {
      sessions: async () => active ? [session, { ...session, repo: "other/private", title: "Different repo" }] : [],
      interactive: async (r, cwd, task) => {
        assert.equal(r, repo);
        assert.equal(cwd, "/demo");
        tasks.push(task);
        return "opened";
      },
    },
    github: { rest: async <T>(path: string) => {
      if (path.includes("/issues?")) return [issue, { ...pr, pull_request: {} }] as T;
      if (path.includes("/pulls?")) return [pr] as T;
      if (path.endsWith("/issues/4")) return issue as T;
      if (path.endsWith("/pulls/5")) return pr as T;
      throw new Error("Unexpected path");
    } },
  });
  const app = createWorkspaceApp((_, q) => q, "test", desk.current(), desk);
  const post = (command: string, agent = "claude", version = command, h: Record<string, string> = headers) =>
    app.request("/rex", { method: "POST", headers: h, body: new URLSearchParams({ command, version, agent }) });
  return { desk, db, app, post, pr, issue, tasks, stop: () => { active = false; } };
}

test("interactive actions require an opted-in local server, cookie, same origin, known target and harness", async () => {
  const { app, post, tasks } = await setup();
  assert.equal((await createWorkspaceApp((_, q) => q, "test").request("/rex", { method: "POST", headers })).status, 404);
  assert.equal((await app.request("/rex", { headers })).status, 404);
  assert.equal((await app.request("/", { headers })).headers.get("referrer-policy"), "same-origin");
  assert.equal((await app.request("/login?tk=test")).headers.get("referrer-policy"), "no-referrer");
  const cmd = "packs agents";
  const badHeaders: Record<string, string>[] = [{ origin: headers.origin }, { cookie: headers.cookie }, { ...headers, origin: "http://localhost:1234" },
    { ...headers, "sec-fetch-site": "same-site" }];
  for (const h of badHeaders) {
    assert.ok((await post(cmd, "claude", cmd, h)).status >= 400);
  }
  for (const res of [await post(cmd, "sh"), await post("packs issues show 99"), await post("packs commits")]) {
    assert.match(res.headers.get("location")!, /unavailable/);
  }
  assert.equal(tasks.length, 0);
  for (const mode of ["workspace", "terminal"]) {
    const out = await (await app.request("/?q=packs+agents&mode=" + mode, { headers })).text();
    assert.match(out, /method="post" action="\/rex"/);
    assert.match(out, /<button type="submit" class="primary"[^>]*>Start in Rex<\/button>/);
    assert.doesNotMatch(out, /class="confirm"/);
    assert.doesNotMatch(out, /Different repo/);
  }
});

test("issues, reviews and existing agent panes use distinct verified targets and log their outcomes", async () => {
  const { desk, post, db, tasks, pr, issue, stop } = await setup();
  assert.equal(desk.current().get("now")!.sections[0].rows[0].command, "packs agents show " + id);
  await post("packs agents");
  await post("packs agents show " + id);
  await post("packs issues show 4", "agy");
  await post("packs prs show 5", "codex", head);
  assert.deepEqual(tasks, [
    { kind: "session", agent: "claude" }, { kind: "resume", pane },
    { kind: "issue", agent: "agy", number: 4 }, { kind: "review", agent: "codex", head, number: 5 },
  ]);
  assert.equal((await recentActions(db)).filter(a => a.ok).length, 4);
  issue.state = "closed";
  pr.head.sha = "b".repeat(40);
  await post("packs prs show 5", "codex", head);
  await post("packs issues show 4");
  assert.equal(tasks.length, 4);
  assert.equal((await recentActions(db))[0].ok, 0);
  await desk.refresh();
  stop();
  await desk.refresh();
  assert.ok(!desk.current().has("packs agents show " + id));
  await post("packs agents show " + id);
  assert.equal(tasks.length, 4);
});
