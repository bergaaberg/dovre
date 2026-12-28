import assert from "node:assert/strict";
import { test } from "node:test";
import { createSnapshotStore, type SourceStatus } from "../src/canary/snapshot.ts";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("snapshot store renders immediately, isolates failures, and distinguishes offline/empty/stale/error/ok", async () => {
  let now = 1_000;
  const gitD = deferred<string[]>();
  const ghShouldFail = { value: false };
  const store = createSnapshotStore({
    scope: { repos: ["owner/a", "owner/b"], activeRepo: "owner/a", activeCwd: "/code/a" },
    now: () => now,
    defaultStaleMs: 5_000,
    sources: [
      { id: "git", label: "Git", load: () => gitD.promise, isEmpty: (d) => (d as string[]).length === 0 },
      {
        id: "gh",
        label: "GitHub",
        load: async () => {
          if (ghShouldFail.value) throw new Error("rate limit");
          return ["pr-1"];
        },
      },
      { id: "rex", label: "Rex", enabled: false, load: async () => ["s-1"] },
      { id: "empty", label: "Empty", load: async () => [], isEmpty: (d) => (d as unknown[]).length === 0 },
    ],
    build: (statuses) => statuses,
  });

  // Immediate cached state before any refresh finishes.
  assert.equal(store.statuses().git.state, "idle");
  assert.equal(store.statuses().rex.state, "offline");
  assert.deepEqual(store.scope.repos, ["owner/a", "owner/b"]);

  // Refresh GitHub & empty independently while Git is still in flight.
  const all = store.refresh();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.statuses().gh.state, "ok");
  assert.equal(store.statuses().empty.state, "empty");
  assert.equal(store.statuses().git.state, "idle");

  // Complete Git.
  gitD.resolve(["abc123"]);
  await all;
  assert.equal(store.statuses().git.state, "ok");

  // Failing GitHub keeps cached data as stale without clearing Git.
  ghShouldFail.value = true;
  await store.refresh("gh");
  assert.equal(store.statuses().gh.state, "stale");
  assert.deepEqual(store.statuses().gh.data, ["pr-1"]);
  assert.equal(store.statuses().gh.error, "rate limit");
  assert.equal(store.statuses().git.state, "ok");
  assert.deepEqual(store.statuses().git.data, ["abc123"]);

  // Recovery clears error and returns to ok.
  ghShouldFail.value = false;
  await store.refresh("gh");
  assert.equal(store.statuses().gh.state, "ok");
  assert.equal(store.statuses().gh.error, null);

  // TTL expiry marks source stale even without an error.
  now += 10_000;
  assert.equal(store.statuses().git.state, "stale");
  store.stop();
});

test("snapshot store reports error without cache, coalesces overlapping refreshes, and discards post-stop results", async () => {
  let calls = 0;
  let pending = deferred<string>();
  let fail = true;
  const events: string[][] = [];
  const store = createSnapshotStore({
    scope: { repos: ["owner/demo"], activeRepo: "owner/demo" },
    now: () => 5_000,
    sources: [
      {
        id: "src",
        label: "Source",
        load: async () => {
          calls++;
          if (calls === 1 && fail) throw new Error("boom");
          return pending.promise;
        },
      },
    ],
    build: (s) => ({ state: s.src.state, data: s.src.data, error: s.src.error }),
  });
  store.hub.subscribe((c) => events.push(c.topics));

  await store.refresh("src");
  assert.equal((store.current() as SourceStatus).state, "error");
  assert.equal((store.current() as SourceStatus).data, null);
  const eventsAfterErr = events.length;

  // Two overlapping refreshes coalesce into one in-flight call + one queued follow-up.
  fail = false;
  const p1 = store.refresh("src");
  const p2 = store.refresh("src");
  assert.equal(calls, 2);
  const first = pending;
  pending = deferred<string>();
  first.resolve("v1");
  await Promise.all([p1, p2]);
  // Give the queued follow-up a tick to run and settle.
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 3);
  pending.resolve("v2");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.statuses().src.data, "v2");
  assert.ok(events.length > eventsAfterErr);

  // Repeating identical data emits no redundant publish.
  const countBeforeSame = events.length;
  store.seed("src", "v2");
  const countAfterSame = events.length;
  assert.equal(countAfterSame, countBeforeSame + 0, "no event expected when signature unchanged");

  // Stop prevents late results from mutating state or publishing.
  const late = deferred<string>();
  const lateStore = createSnapshotStore({
    scope: { repos: ["owner/other"], activeRepo: "owner/other" },
    sources: [{ id: "slow", label: "Slow", load: () => late.promise }],
    build: (s) => s.slow,
  });
  const lateEvents: string[][] = [];
  lateStore.hub.subscribe((c) => lateEvents.push(c.topics));
  const lateRefresh = lateStore.refresh("slow");
  lateStore.stop();
  late.resolve("should-be-dropped");
  await lateRefresh;
  assert.equal(lateStore.statuses().slow.data, null);
  assert.equal(lateEvents.length, 0);

  // Cross-workspace isolation.
  assert.equal(store.statuses().src.data, "v2");
  assert.equal(lateStore.statuses().slow.data, null);
});

test("a projection failure keeps the last view without blaming the successful read", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  let value = 0;
  const store = createSnapshotStore({
    scope: { repos: ["owner/web"], activeRepo: "owner/web" },
    sources: [{ id: "data", label: "Data", load: async () => ++value }],
    build: (s) => {
      if (s.data.data === 2) throw new Error("broken projection");
      return s.data.data;
    },
  });
  await store.refresh();
  await store.refresh();
  assert.equal(store.current(), 1);
  assert.equal(store.statuses().data.state, "ok");
  assert.equal(store.statuses().data.data, 2);
  assert.equal(log.mock.callCount(), 1);
  await store.refresh();
  assert.equal(store.current(), 3);
});
