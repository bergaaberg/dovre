import assert from "node:assert/strict";
import { test } from "node:test";
import { projectAgentPack, type AgentSessionRecord } from "../src/canary/agents.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { createWorkspaceHost } from "../src/canary/host.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createTasksStore, executeTaskAction, taskLabel, taskVersion } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";

const cookie = { cookie: "dovre_canary=tok" };
const formHeaders = {
  ...cookie,
  origin: "http://localhost",
  "content-type": "application/x-www-form-urlencoded",
};

test("tasks.start defaults to two-click confirmation and guards duplicate starts", async () => {
  const nowMs = 1_767_000_000_000;
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv(), now: () => nowMs });
  await store.migrate();
  const task = await store.create({ title: "Wire Rex handoff", kind: "task", status: "next", repo: "owner/app" }, "");
  const lbl = taskLabel(task.id, task.kind);
  const host = await createWorkspaceHost({
    repos: ["owner/app"],
    owners: "owner",
    loadTasks: async () => store.list(""),
    now: () => nowMs,
  });
  const app = createWorkspaceApp(
    (_, q) => q,
    "tok",
    host.current(),
    undefined,
    {
      db: db.DB,
      handle: async (input) => {
        const res = await executeTaskAction(input, {
          store,
          viewer: "",
          owners: "owner",
          now: () => nowMs,
          launchRex: async () => ({ ok: true, message: "Started in Rex." }),
        });
        if (res.ok) await host.refresh("tasks");
        return res;
      },
    },
    host,
  );

  // Two-click <details class="confirm"> card rendered before starting.
  const before = await (await app.request(`/?q=packs+tasks+show+${lbl}&from=packs+tasks`, { headers: cookie })).text();
  assert.match(before, /<details class="confirm"><summary>Start agent<\/summary>/);

  // First start succeeds and records status=starting.
  const first = await app.request("/act", {
    method: "POST",
    headers: formHeaders,
    body: new URLSearchParams({
      command: `packs tasks show ${lbl}`,
      actionId: "start-agent",
      op: "tasks.start_agent",
      version: taskVersion(task),
      field_harness: "codex",
    }).toString(),
  });
  assert.equal(first.status, 303);
  assert.equal(new URL(first.headers.get("location")!, "http://localhost").searchParams.get("act"), "ok");

  // UI omits start-agent while run is active.
  const after = await (await app.request(`/?q=packs+tasks+show+${lbl}&from=packs+tasks`, { headers: cookie })).text();
  assert.doesNotMatch(after, /name="actionId" value="start-agent"/);

  // Direct execution also refuses duplicate starts.
  const dup = await executeTaskAction(
    { command: `packs tasks show ${lbl}`, actionId: "start-agent", op: "tasks.start_agent", version: taskVersion(task), fields: { harness: "codex" } },
    { store, viewer: "", owners: "owner", now: () => nowMs, launchRex: async () => ({ ok: true }) },
  );
  assert.equal(dup.ok, false);
  assert.match(dup.message, /already active/);
});

test("projectAgentPack emits Start session and Return to pane actions safely and POST /act handles them", async () => {
  const sessions: AgentSessionRecord[] = [
    { sessionId: "live-1", title: "Live pane", intent: "issue", targetRef: "#1", harness: "claude", repo: "owner/app", state: "needs_input", pane: "%7", updatedAt: 1000 },
    { sessionId: "ended-1", title: "Ended pane", intent: "session", harness: "codex", repo: "owner/app", state: "ended", pane: "%8", updatedAt: 500 },
  ];
  const enabled = projectAgentPack(sessions, { controlEnabled: true, defaultRepo: "owner/app" }).pack;
  assert.equal(enabled.page?.actions?.[0]?.op, "agents.start");
  assert.equal(enabled.entries.find((e) => e.id === "live-1")?.actions?.[0]?.op, "agents.resume");
  assert.equal(enabled.entries.find((e) => e.id === "ended-1")?.actions, undefined);

  const disabled = projectAgentPack(sessions, { controlEnabled: false }).pack;
  assert.equal(disabled.page?.actions, undefined);
  assert.equal(disabled.entries.find((e) => e.id === "live-1")?.actions, undefined);

  const calls: string[] = [];
  const host = await createWorkspaceHost({
    repos: ["owner/app"],
    owners: "owner",
    loadSessions: async () => sessions,
    rexControlEnabled: true,
  });
  const app = createWorkspaceApp(
    (_, q) => q,
    "tok",
    host.current(),
    undefined,
    {
      handle: async (input) => {
        calls.push(`${input.op}:${input.version}:${input.fields.harness ?? ""}`);
        return { ok: true, message: "ok" };
      },
    },
    host,
  );

  const startRes = await app.request("/act", {
    method: "POST",
    headers: formHeaders,
    body: new URLSearchParams({ command: "packs agents", actionId: "start-session", op: "agents.start", version: "agents", field_harness: "agy" }).toString(),
  });
  assert.equal(startRes.status, 303);
  assert.equal(new URL(startRes.headers.get("location")!, "http://localhost").searchParams.get("act"), "ok");

  const resumeRes = await app.request("/act", {
    method: "POST",
    headers: formHeaders,
    body: new URLSearchParams({ command: "packs agents show live-1", actionId: "resume", op: "agents.resume", version: "%7" }).toString(),
  });
  assert.equal(resumeRes.status, 303);
  assert.equal(new URL(resumeRes.headers.get("location")!, "http://localhost").searchParams.get("act"), "ok");
  assert.deepEqual(calls, ["agents.start:agents:agy", "agents.resume:%7:"]);
});
