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
  let value = "v1";
  let pending = deferred<void>();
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
          const snapshot = value;
          await pending.promise;
          return snapshot;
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

  // Overlapping refreshes coalesce into one in-flight call + one queued follow-up.
  fail = false;
  const p1 = store.refresh("src");
  // A write lands while the first read still holds the pre-write value.
  value = "v2";
  let afterWrite = "";
  const p2 = store.refresh("src").then(() => { afterWrite = String(store.current().data); });
  const p3 = store.refresh("src");
  assert.equal(calls, 2);
  const first = pending;
  pending = deferred<void>();
  first.resolve();
  await p1;
  assert.equal(afterWrite, "");
  assert.equal(calls, 3);
  pending.resolve();
  await Promise.all([p2, p3]);
  assert.equal(afterWrite, "v2");
  assert.equal(calls, 3);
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

test("a text that only grows older is not a change, but anything else in it is", async () => {
  let at = 0;
  let note = "Ada";
  const store = createSnapshotStore({
    scope: { repos: ["owner/web"], activeRepo: "owner/web" },
    sources: [{ id: "data", label: "Data", load: async () => 1 }],
    build: () => new Map([["status", `${note}, ${["just now", "3m ago", "12 min ago", "2h ago", "3 h ago", "4 d ago"][at]}`]]),
  });
  await store.refresh();
  let events = 0;
  store.hub.subscribe(() => events++);
  for (at = 1; at < 6; at++) await store.refresh();
  at = 5;
  assert.equal(events, 0);
  assert.equal(store.current().get("status"), "Ada, 4 d ago");
  note = "Bo";
  await store.refresh();
  assert.equal(events, 1);
});

test("without shared reads every refresh reads for itself, and an older answer never replaces a newer one", async () => {
  const answers: ReturnType<typeof deferred<string>>[] = [];
  const store = createSnapshotStore({
    scope: { repos: ["owner/web"], activeRepo: "owner/web" },
    shareReads: false,
    sources: [{ id: "src", label: "Source", load: () => (answers.push(deferred<string>()), answers.at(-1)!.promise) }],
    build: (s) => s.src.data,
  });
  void store.refresh("src"); // Its request ends, so it never answers.
  const older = store.refresh("src");
  const newer = store.refresh("src");
  assert.equal(answers.length, 3);
  answers[2]!.resolve("new");
  await newer;
  answers[1]!.resolve("old");
  await older;
  assert.equal(store.current(), "new");
});
