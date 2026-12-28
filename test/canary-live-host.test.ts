import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { createWorkspaceHost } from "../src/canary/host.ts";
import type { Pack } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createTasksStore, executeTaskAction, taskLabel } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";

const cookie = { cookie: "dovre_canary=tok" };
const formHeaders = {
  ...cookie,
  origin: "http://localhost",
  "content-type": "application/x-www-form-urlencoded",
};

function commitLine(sha: string, ts: number, title: string): string {
  return `${sha}\0${ts}\0${title}\0`;
}

function chartPack(): Pack {
  return {
    id: "pulse",
    name: "Pulse",
    icon: "health",
    about: "Chart showcase",
    entries: [],
    page: {
      blocks: [
        {
          kind: "chart",
          variant: "sparkline",
          title: "Latency",
          labels: ["Mon", "Tue", "Wed"],
          series: [{ label: "p95", values: [12, 18, 15], tone: "accent" }],
        },
      ],
    },
  };
}

async function setup() {
  const nowMs = 1_767_000_000_000;
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv(), now: () => nowMs });
  await store.migrate();
  const shared = await store.create({ title: "Public doing task", kind: "bug", status: "doing", priority: "high", repo: "owner/alpha" }, "alice@example.com");
  const priv = await store.create({ title: "Private secret task", status: "doing", priority: "urgent", private: true }, "bob@example.com");
  const host = await createWorkspaceHost({
    repos: ["owner/alpha", "owner/beta"],
    owners: "owner",
    checkouts: [
      { repo: "owner/alpha", cwd: "/tmp/alpha", label: "alpha" },
      { repo: "owner/beta", cwd: "/tmp/beta", label: "beta" },
    ],
    activeRepo: "owner/alpha",
    viewer: "alice@example.com",
    loadGit: async (c) =>
      c.repo === "owner/alpha"
        ? commitLine("a".repeat(40), Math.floor(nowMs / 1000), "Alpha head commit")
        : commitLine("b".repeat(40), Math.floor(nowMs / 1000), "Beta head commit"),
    loadTasks: async () => store.list("alice@example.com"),
    extraPacks: () => [chartPack()],
    now: () => nowMs,
  });
  const engine = existsSync("dist/canary/resolve.wasm")
    ? resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")))
    : (routes: string[], q: string) => routes.find((r) => r === q);
  const app = createWorkspaceApp(
    engine,
    "tok",
    host.current(),
    undefined,
    {
      db: db.DB,
      handle: async (input) => {
        const res = await executeTaskAction(input, { store, viewer: "alice@example.com", owners: "owner", now: () => nowMs });
        if (res.ok) await host.refresh("tasks");
        return res;
      },
    },
    host,
  );
  return { host, app, store, shared, priv };
}

test("WorkspaceHost projects Tasks, excludes private tasks from home views, and renders chart packs without inline styles", async () => {
  const { app, host, shared, priv } = await setup();
  const nowJson = JSON.stringify(host.current().get("now"));
  const todayJson = JSON.stringify(host.current().get("today"));
  const needsJson = JSON.stringify(host.current().get("needs"));
  assert.doesNotMatch(nowJson + todayJson + needsJson, /Private secret task/);
  assert.ok(host.current().has("packs tasks"));
  assert.ok(host.current().has("packs pulse"));

  const page = await (await app.request("/?q=packs+pulse", { headers: cookie })).text();
  assert.match(page, /class="cx-repo-menu"/);
  assert.match(page, /<button type="submit" name="repo" value="owner\/alpha" aria-current="true">alpha<\/button>/);
  assert.doesNotMatch(page, /<select name="repo"/);
  assert.match(page, /class="cx-chart"/);
  assert.doesNotMatch(page, /\sstyle="/i);

  const board = await (await app.request("/?q=packs+tasks+board", { headers: cookie })).text();
  assert.match(board, /Public doing task/);
  assert.doesNotMatch(board, /Private secret task/);
  assert.doesNotMatch(board, /\sstyle="/i);

  const filtered = await app.request("/api/view?q=packs+tasks+list+--status+doing+--sort+priority", { headers: cookie });
  if (filtered.status === 200) {
    const body = await filtered.json() as { summary: string };
    assert.match(body.summary, /Showing 1 of 1/);
  }
  assert.ok(shared.id !== priv.id);
});

test("POST /checkout enforces strict origin and switches active checkout commits", async () => {
  const { app } = await setup();
  const before = await (await app.request("/api/view?q=packs+commits", { headers: cookie })).json() as { summary: string };
  assert.match(before.summary, /alpha/);

  const cross = await app.request("/checkout", {
    method: "POST",
    headers: { ...formHeaders, origin: "https://evil.example" },
    body: new URLSearchParams({ repo: "owner/beta", q: "packs commits", mode: "workspace" }).toString(),
  });
  assert.ok(cross.status >= 400);

  const ok = await app.request("/checkout", {
    method: "POST",
    headers: formHeaders,
    body: new URLSearchParams({ repo: "owner/beta", q: "packs commits", mode: "workspace", skin: "workbench" }).toString(),
  });
  assert.equal(ok.status, 303);
  const loc = new URL(ok.headers.get("location")!, "http://localhost");
  assert.equal(loc.searchParams.get("q"), "packs commits");
  assert.equal(loc.searchParams.get("skin"), "workbench");

  const after = await (await app.request("/api/view?q=packs+commits", { headers: cookie })).json() as { summary: string };
  assert.match(after.summary, /beta/);
});

test("POST /act mutates a task, refreshes host, and updates subsequent views", async () => {
  const { app, shared } = await setup();
  const lbl = taskLabel(shared.id, shared.kind);
  const res = await app.request("/act", {
    method: "POST",
    headers: formHeaders,
    body: new URLSearchParams({
      command: "packs tasks",
      actionId: "create",
      op: "tasks.create",
      version: "list",
      field_title: "Live created task",
      field_kind: "task",
      field_priority: "normal",
    }).toString(),
  });
  assert.equal(res.status, 303);
  assert.equal(new URL(res.headers.get("location")!, "http://localhost").searchParams.get("act"), "ok");

  const tasksView = await (await app.request("/api/view?q=packs+tasks", { headers: cookie })).json() as { summary: string; sections: unknown };
  assert.match(tasksView.summary, /2 open/);
  assert.match(JSON.stringify(tasksView), /Live created task/);
  assert.match(JSON.stringify(tasksView), new RegExp(lbl));
});

test("a change visible only to the task owner still publishes once", async () => {
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB);
  await store.migrate();
  const owner = "owner@example.com";
  let task = await store.create({ title: "Private original", private: true }, owner);
  const host = await createWorkspaceHost({
    repos: ["owner/web"], owners: "owner", loadTasks: async () => ({ tasks: [task], runs: [] }),
  });
  const views = (viewer?: string) => JSON.stringify([...host.forViewer(viewer)]);
  assert.match(views(owner), /Private original/);
  let events = 0;
  host.hub.subscribe(() => events++);
  task = { ...task, title: "Private revision" };
  await host.refresh("tasks");
  assert.equal(events, 1);
  assert.doesNotMatch(views(), /Private revision/);
  assert.match(views(owner), /Private revision/);
  await host.refresh("tasks");
  assert.equal(events, 1);
});
