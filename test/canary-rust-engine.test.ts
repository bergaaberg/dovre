import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createCanary } from "../src/canary/app.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createHub } from "../src/live.ts";
import { projectNotifications } from "../src/canary/notifications.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { projectHomeViews, type PackContribution } from "../src/canary/projections.ts";
import { resolver, type SearchDoc } from "../src/canary/resolve.ts";
import { createTasksStore, tasksCanaryPack } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";

const wasmPath = "dist/canary/resolve.wasm";

function loadEngine() {
  return resolver(new WebAssembly.Module(readFileSync(wasmPath)));
}

test("growable Wasm ABI handles >48 KiB search corpus and >48 KiB unified diff", (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = loadEngine();

  // > 48 KiB search corpus (exceeds legacy 32 KiB static buffer).
  const docs: SearchDoc[] = Array.from({ length: 180 }, (_, i) => ({
    pack: "notes",
    layout: i === 179 ? "detail" : "list",
    command: `packs notes show N-${i}`,
    title: i === 179 ? "Quartz deployment checklist" : `Routine note ${i}`,
    summary: "x".repeat(260),
    snippets: [i === 179 ? "Contains needle_target for verification" : "filler content"],
  }));
  const hits = engine.search(docs, "qaurtz deployment", 10);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].index, 179);
  assert.ok(hits[0].score > 0);

  // > 48 KiB unified diff payload.
  const bodyLines = Array.from({ length: 850 }, (_, i) => `+export const line_${i} = ${i}; // ${"d".repeat(40)}`);
  const bigDiff = [
    "diff --git a/src/large.ts b/src/large.ts",
    "--- a/src/large.ts",
    "+++ b/src/large.ts",
    `@@ -0,0 +1,${bodyLines.length} @@`,
    ...bodyLines,
  ].join("\n");
  assert.ok(bigDiff.length > 48_000);
  const parsed = engine.parseDiff(bigDiff, 50);
  assert.equal(parsed.files.length, 1);
  assert.equal(parsed.files[0].path, "src/large.ts");
  assert.equal(parsed.totalAdded, bodyLines.length);
  assert.equal(parsed.totalRemoved, 0);
  assert.equal(parsed.truncated, true);
  assert.equal(parsed.lines.length, 50);
});

test("GET /api/search runs fuzzy Rust/Wasm search and enforces viewer privacy", async (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = loadEngine();
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv() });
  await store.migrate();
  await store.create({ title: "Alice private roadmap", status: "doing", priority: "urgent", private: true }, "alice@example.com");
  await store.create({ title: "Shared mobile menu overflow", kind: "bug", status: "doing", priority: "high" }, "alice@example.com");

  const home = (): View[] => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
    { command: "needs", title: "Needs", summary: "", layout: "list", sections: [] },
  ];
  const aliceData = await store.list("alice@example.com");
  const bobData = await store.list("bob@example.com");
  const viewsFor = (viewer?: string) =>
    viewer === "alice@example.com"
      ? workspace("Test", [tasksCanaryPack({ ...aliceData, viewer })], home)
      : workspace("Test", [tasksCanaryPack({ ...bobData, viewer: "bob@example.com" })], home);

  const auth = {
    mode: "hosted" as const,
    async authenticate(req: Request) {
      const user = req.headers.get("x-user");
      return user ? { kind: "allow" as const, viewer: user, mode: "hosted" as const } : { kind: "deny" as const, status: 404 as const };
    },
  };
  const app = createCanary(engine, auth, viewsFor("bob@example.com"), undefined, undefined, {
    current: () => viewsFor("bob@example.com"),
    forViewer: viewsFor,
    checkouts: () => [],
    activeCheckout: () => undefined,
    scope: () => ({ repos: [], activeRepo: "" }),
    selectCheckout: async () => false,
    statuses: () => ({}),
    refresh: async () => {},
    start: () => {},
    stop: () => {},
    hub: createHub(),
  });

  const denied = await app.fetch(new Request("https://canary.example.com/api/search?q=mobile"));
  assert.equal(denied.status, 404);

  const aliceRes = await app.fetch(new Request("https://canary.example.com/api/search?q=rodamap", {
    headers: { "x-user": "alice@example.com" },
  }));
  assert.equal(aliceRes.status, 200);
  const aliceBody = (await aliceRes.json()) as { hits: Array<{ title: string }> };
  assert.ok(aliceBody.hits.some((h) => h.title.includes("Alice private roadmap")));

  const bobRes = await app.fetch(new Request("https://canary.example.com/api/search?q=rodamap", {
    headers: { "x-user": "bob@example.com" },
  }));
  assert.equal(bobRes.status, 200);
  const bobBody = (await bobRes.json()) as { hits: Array<{ title: string }> };
  assert.equal(bobBody.hits.length, 0);

  const fuzzyRes = await app.fetch(new Request("https://canary.example.com/api/search?q=moblie+menu", {
    headers: { "x-user": "bob@example.com" },
  }));
  const fuzzyBody = (await fuzzyRes.json()) as { hits: Array<{ title: string }> };
  assert.ok(fuzzyBody.hits.some((h) => h.title.includes("Shared mobile menu overflow")));
});

test("Rust/Wasm ranking matches JS projectHomeViews and projectNotifications identically", (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = loadEngine();
  const now = Date.UTC(2026, 11, 27, 12, 0, 0);
  const contributions: PackContribution[] = [
    {
      packId: "agents",
      packName: "Agents",
      attention: [
        { id: "ag-1", dedupeKey: "ag:dup", kind: "blocked_agent", title: "Blocked low", priority: 20, timestamp: now - 5_000, viewer: "alice@example.com" },
        { id: "ag-2", dedupeKey: "ag:dup", kind: "blocked_agent", title: "Blocked high", priority: 5, timestamp: now - 10_000, viewer: "alice@example.com" },
        { id: "ag-bob", kind: "blocked_agent", title: "Bob private", priority: 1, timestamp: now, viewer: "bob@example.com" },
        { id: "ag-act", kind: "active_work", title: "Working", timestamp: now - 1_000 },
      ],
      agenda: [
        { id: "due-late", title: "Late", dueAt: now + 3_600_000 },
        { id: "due-early", title: "Early", dueAt: now - 3_600_000 },
      ],
      activity: [
        { id: "ev-1", title: "First", timestamp: now - 10_000 },
        { id: "ev-2", title: "Second", timestamp: now - 2_000 },
      ],
    },
    {
      packId: "deploys",
      packName: "Deploys",
      attention: [
        { id: "dep-1", kind: "pending_decision", title: "Approve prod", priority: 10, timestamp: now - 500 },
        { id: "ci-1", kind: "failed_checks", title: "CI red", priority: 10, timestamp: now - 100 },
      ],
    },
  ];

  const opts = { now, timeZone: "UTC", viewer: "alice@example.com", nowLimit: 5 };
  assert.deepEqual(projectHomeViews(contributions, { ...opts, engine }), projectHomeViews(contributions, opts));
  assert.deepEqual(
    projectNotifications(contributions, { viewer: "alice@example.com", engine }),
    projectNotifications(contributions, { viewer: "alice@example.com" }),
  );
  assert.deepEqual(
    projectNotifications(contributions, { viewer: "alice@example.com", kinds: ["failed_checks"], engine }),
    projectNotifications(contributions, { viewer: "alice@example.com", kinds: ["failed_checks"] }),
  );
});

test("unified diff parser preserves tabs, classifies binary files, and reports hunk stats", (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = loadEngine();
  const raw = [
    "diff --git a/src/util.ts b/src/util.ts",
    "--- a/src/util.ts",
    "+++ b/src/util.ts",
    "@@ -4,2 +4,3 @@ export function sum()",
    " \tconst a = 1;",
    "-\treturn a;",
    "+\treturn a + 2;",
    "+\t// added",
    "diff --git a/public/icon.png b/public/icon.png",
    "Binary files a/public/icon.png and b/public/icon.png differ",
  ].join("\n");
  const parsed = engine.parseDiff(raw);
  assert.equal(parsed.files.length, 2);
  assert.deepEqual(parsed.files[0], { path: "src/util.ts", added: 2, removed: 1, hunks: 1, binary: false });
  assert.deepEqual(parsed.files[1], { path: "public/icon.png", added: 0, removed: 0, hunks: 0, binary: true });
  assert.equal(parsed.truncated, false);
  const addLine = parsed.lines.find((l) => l.kind === "add");
  assert.ok(addLine);
  assert.equal(addLine.newLine, 5);
  assert.equal(addLine.text, "\treturn a + 2;");
});

test("RESOLVE suggests close commands on typos without guessing noise", (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = loadEngine();
  const ops = [
    { id: "core.now", command: "now", title: "Now", summary: "" },
    { id: "pack.tasks", command: "packs tasks", title: "Tasks", summary: "" },
  ];
  const typo = engine.resolve(ops, "packs taks");
  assert.equal(typo.ok, false);
  if (!typo.ok) {
    assert.equal(typo.code, "unknown_command");
    assert.match(typo.message, /Did you mean `packs tasks`\?/);
  }
  const noise = engine.resolve(ops, "zzzzzzzz");
  assert.equal(noise.ok, false);
  if (!noise.ok) assert.doesNotMatch(noise.message, /Did you mean/);
});
