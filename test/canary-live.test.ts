import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { liveScript } from "../src/canary/live-client.ts";
import { attachLiveEvents } from "../src/canary/live-events.ts";
import { catalog } from "../src/canary/model.ts";
import { navigation } from "../src/canary/navigation.ts";
import type { RexDesk } from "../src/canary/rex.ts";
import { createSnapshotStore } from "../src/canary/snapshot.ts";
import { createHub } from "../src/live.ts";

function fakeDesk() {
  let label = "First snapshot";
  const hub = createHub(() => 10_000);
  let views = catalog(10_000);
  views = Object.assign(views, { label });
  const store = createSnapshotStore<typeof views>({
    scope: { repos: ["owner/repo"], activeRepo: "owner/repo" },
    sources: [{ id: "main", label: "Main", load: async () => label }],
    build: (statuses) => {
      const current = String(statuses.main.data ?? "First snapshot");
      return Object.assign(catalog(10_000), { label: current });
    },
    signature: (v) => v.label,
    hub,
    now: () => 10_000,
  });
  const desk: RexDesk = {
    current: () => store.current() ?? views,
    act: async () => true,
    refresh: (id) => store.refresh(id),
    hub,
  };
  return {
    desk,
    hub,
    setLabel: (next: string) => { label = next; },
  };
}

test("/api/events enforces local + cookie auth boundary and streams hub updates", async () => {
  const { desk, hub, setLabel } = fakeDesk();
  const app = createWorkspaceApp((routes, input) => (routes.includes(input) ? input : undefined), "tok", catalog(10_000), desk);

  // Unauthenticated or non-local requests are rejected.
  const noAuth = await app.request("http://localhost/api/events");
  assert.equal(noAuth.status, 404);
  const remote = await app.request("http://example.com/api/events", { headers: { Cookie: "dovre_canary=tok" } });
  assert.equal(remote.status, 404);

  // Authenticated local request streams SSE and publishes only on real changes.
  const controller = new AbortController();
  const res = await app.request("http://localhost/api/events", {
    headers: { Cookie: "dovre_canary=tok" },
    signal: controller.signal,
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();

  const initial = decoder.decode((await reader.read()).value);
  assert.match(initial, /: connected/);
  assert.equal(hub.size(), 1);

  setLabel("Second snapshot");
  await desk.refresh!();
  const firstFrame = decoder.decode((await reader.read()).value);
  assert.match(firstFrame, /event: update/);
  assert.match(firstFrame, /"topics":/);

  // No-op refresh produces no change; updating again emits the next frame.
  await desk.refresh!();
  assert.equal(desk.current().label, "Second snapshot");

  // No-script reload reflects the latest snapshot immediately.
  setLabel("Updated snapshot");
  await desk.refresh!();
  const secondFrame = decoder.decode((await reader.read()).value);
  assert.match(secondFrame, /event: update/);

  const htmlRes = await app.request("http://localhost/?q=now", { headers: { Cookie: "dovre_canary=tok" } });
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /data-live="true"/);
  assert.match(html, /id="cx-live-status"/);
  assert.match(html, /Updated snapshot/);

  await reader.cancel();
  controller.abort();
  assert.equal(hub.size(), 0);
});

test("polled events (Workers) deliver changes from the stream's own timer, not the publisher", async () => {
  const hub = createHub(() => 10_000);
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  attachLiveEvents(app, hub, { pollMs: 5 });
  assert.equal(hub.size(), 1, "one plain-data subscriber, however many streams");
  const res = await app.request("/api/events");
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const reader = res.body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await read(), /: connected/);
  hub.publish(["canary"]);
  hub.publish(["canary", "canary:github"]);
  const frame = await read();
  assert.match(frame, /event: update/);
  assert.match(frame, /canary:github/, "changes between two looks arrive as the newest one");
  await reader.cancel();
  assert.equal(hub.size(), 1);
});

test("live client preserves terminal state, scroll, focus, sheets, and handles disappeared records", () => {
  assert.ok(navigation.includes("EventSource(\"/api/events\")"));
  assert.match(liveScript, /window\.scrollTo\(\{ top: scrollY/);
  assert.match(liveScript, /restoreFocus\(focusKey\)/);
  assert.match(liveScript, /keepSheet/);
  assert.match(liveScript, /refreshTerminalMeta/);
  assert.match(liveScript, /\/api\/complete\?q=/);
  assert.match(liveScript, /This record is no longer available\./);
  assert.match(liveScript, /Back to list/);
  // Terminal updates never clear #cx-log or prompt input.
  assert.doesNotMatch(liveScript, /cx-log[\s\S]*replaceChildren/);
  assert.doesNotMatch(liveScript, /prompt\.value\s*=/);
});
