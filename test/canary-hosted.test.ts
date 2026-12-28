import assert from "node:assert/strict";
import { test } from "node:test";
import { createServiceClient, isExecutionAllowed, redactSecret, resolvePackSettings, type ServiceBinding } from "../src/canary/hosted.ts";

const NOW = Date.UTC(2026, 11, 27, 10, 5);

test("hosted boundary validates execution mode, secret redaction, and service envelopes", async () => {
  assert.equal(isExecutionAllowed("hosted-only", "hosted"), true);
  assert.equal(isExecutionAllowed("hosted-only", "local"), false);
  assert.equal(isExecutionAllowed("local-only", "local"), true);
  assert.equal(isExecutionAllowed("any", "local"), true);

  assert.equal(redactSecret(undefined), "(unset)");
  assert.equal(redactSecret("short"), "••••");
  assert.equal(redactSecret("super-secret-token-9876"), "••••9876");

  const resolved = resolvePackSettings(
    [
      { key: "JOBS", label: "Jobs", defaultValue: "sync,digest" },
      { key: "SHOP_SECRET", label: "Secret", secret: true },
      { key: "REQUIRED_KEY", label: "Req", required: true },
    ],
    { SHOP_SECRET: "super-secret-token-9876" },
  );
  assert.equal(resolved.ok, false);
  assert.deepEqual(resolved.missing, ["REQUIRED_KEY"]);
  assert.equal(resolved.redacted.SHOP_SECRET, "••••9876");
  assert.equal(resolved.values.JOBS, "sync,digest");

  // Offline without binding
  const offlineClient = createServiceClient({});
  assert.equal(offlineClient.available, false);
  assert.equal((await offlineClient.getJson("/ops/snapshot")).state, "offline");

  // SSRF path rejection + ok + stale fallback + error
  let failNext = false;
  const binding: ServiceBinding = {
    async fetch() {
      if (failNext) return new Response("boom", { status: 502 });
      return new Response(JSON.stringify({ value: 42 }), { status: 200 });
    },
  };
  const client = createServiceClient({ binding, now: () => NOW });
  assert.equal((await client.getJson("https://evil.example/steal")).state, "error");
  assert.equal((await client.getJson("//evil.example/steal")).state, "error");
  const ok = await client.getJson<{ value: number }>("/ops/data");
  assert.equal(ok.state, "ok");
  assert.equal(ok.data.value, 42);

  failNext = true;
  const stale = await client.getJson<{ value: number }>("/ops/data", undefined, { data: ok.data, fetchedAt: NOW - 1000 });
  assert.equal(stale.state, "stale");
  assert.equal(stale.data.value, 42);
  const err = await client.getJson<{ value: number }>("/ops/data");
  assert.equal(err.state, "error");
  assert.equal(err.status, 502);
});
