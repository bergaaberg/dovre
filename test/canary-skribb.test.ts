import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { createCanary } from "../src/canary/app.ts";
import { hostedAccessAuth } from "../src/canary/auth.ts";
import { createCanaryHost } from "../src/canary/host.ts";
import {
  createServiceClient,
  isExecutionAllowed,
  redactSecret,
  resolvePackSettings,
  type ServiceBinding,
} from "../src/canary/hosted.ts";
import { listCanaryMcpTools, searchCanaryWorkspace } from "../src/canary/mcp.ts";
import { projectNotifications } from "../src/canary/notifications.ts";
import { viewFor, workspace, type View } from "../src/canary/pack.ts";
import {
  createSkribbActionHandler,
  createSkribbClient,
  SKRIBB_SETTINGS,
  skribbCanaryPack,
  skribbContributions,
  type SkribbSnapshot,
} from "../src/canary/skribb.ts";
import { canaryPage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";

const NOW = Date.UTC(2026, 11, 27, 10, 0, 0);

function sampleSnapshot(): SkribbSnapshot {
  return {
    generatedAt: "2026-12-27T10:00:00Z",
    requests24h: 83_230,
    errorRatePct: 0.2,
    checksFailing: 2,
    checksTotal: 7,
    mrrNok: 42_500,
    mrrDeltaPct: 8.4,
    startups: [
      {
        id: "rayru-1",
        domain: "rayru.skribb.no",
        step: "ready",
        tries: 1,
        error: "HTTP 500: SEED_ERROR <script>alert(1)</script>",
        at: "2026-12-17T22:43:00Z",
      },
    ],
    jobs: [
      { name: "reconcile-stripe", state: "ok", lastOk: "18h ago" },
      { name: "reader-digest-weekly", state: "late", lastOk: "30h ago", note: "Overdue 4h" },
    ],
    accounts: [
      { id: "ola", handle: "ola.skribb.no", email: "ola@example.com", archetype: "active-writer", status: "active", plan: "paid", posts: 24, domain: "ola.no", updatedAt: "2026-12-26T09:00:00Z" },
      { id: "kari", handle: "kari.skribb.no", email: "kari@example.com", archetype: "domain-only", status: "active", plan: "paid", posts: 0, domain: "kari.no", updatedAt: "2026-12-25T12:00:00Z" },
      { id: "per", handle: "per.skribb.no", email: "per@example.com", archetype: "trial", status: "paused", plan: "free", posts: 1, updatedAt: "2026-12-20T08:00:00Z" },
    ],
    requestTrend: { labels: ["Mon", "Tue", "Wed", "Thu"], values: [18_000, 21_000, 20_500, 23_730] },
    revenueMonths: { labels: ["Sep", "Oct", "Nov", "Dec"], values: [31_000, 34_500, 39_200, 42_500] },
    signups: {
      labels: ["Sep", "Oct", "Nov", "Dec"],
      activeWriters: [4, 6, 7, 9],
      domainOnly: [2, 3, 5, 4],
      trials: [5, 4, 6, 8],
    },
  };
}

const home = (): View[] => [
  { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
];

test("hosted boundary validates execution mode, secret redaction, and service envelopes", async () => {
  assert.equal(isExecutionAllowed("hosted-only", "hosted"), true);
  assert.equal(isExecutionAllowed("hosted-only", "local"), false);
  assert.equal(isExecutionAllowed("local-only", "local"), true);
  assert.equal(isExecutionAllowed("any", "local"), true);

  assert.equal(redactSecret(undefined), "(unset)");
  assert.equal(redactSecret("short"), "••••");
  assert.equal(redactSecret("super-secret-token-9876"), "••••9876");

  const resolved = resolvePackSettings(
    [...SKRIBB_SETTINGS, { key: "REQUIRED_KEY", label: "Req", required: true }],
    { SKRIBB_OPS_SECRET: "super-secret-token-9876" },
  );
  assert.equal(resolved.ok, false);
  assert.deepEqual(resolved.missing, ["REQUIRED_KEY"]);
  assert.equal(resolved.redacted.SKRIBB_OPS_SECRET, "••••9876");
  assert.equal(resolved.values.OPS_JOBS, "reconcile-stripe,account-hard-delete,reader-digest-weekly");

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

test("skribbCanaryPack degrades cleanly locally and renders all 5 hosted tabs with charts", () => {
  const snap = sampleSnapshot();
  const localPack = skribbCanaryPack({
    runtime: "local",
    envelope: { state: "ok", data: snap, fetchedAt: NOW },
    env: { SKRIBB_OPS_SECRET: "secret-value-1234" },
  });
  const localViews = workspace("Local", [localPack], home);
  const localHtml = String(canaryPage(localViews, localViews.get("packs skribb")!, false));
  assert.match(localHtml, /hosted-only/);
  assert.match(localHtml, /••••1234/);
  assert.doesNotMatch(localHtml, /secret-value-1234/);
  assert.doesNotMatch(localHtml, /action="\/act"/);

  const hostedPack = skribbCanaryPack({
    runtime: "hosted",
    envelope: { state: "ok", data: snap, fetchedAt: NOW },
    now: NOW,
  });
  const views = workspace("Hosted", [hostedPack], home);
  assert.equal(views.defaultClicks.get("skribb.account.toggle"), "twice");
  assert.equal(views.defaultClicks.get("skribb.account.invite"), "twice");
  assert.equal(views.defaultClicks.get("skribb.startup.retry"), "twice");

  for (const cmd of [
    "packs skribb",
    "packs skribb tab health",
    "packs skribb tab accounts",
    "packs skribb tab revenue",
    "packs skribb tab growth",
  ]) {
    const view = viewFor(views, cmd);
    assert.ok(view, `Missing view for ${cmd}`);
    const html = String(canaryPage(views, view, false));
    assert.match(html, /class="cx-tabs-bar"/);
    assert.doesNotMatch(html, /\sstyle="/i);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  }
  assert.match(String(canaryPage(views, viewFor(views, "packs skribb tab revenue")!, false)), /Monthly MRR/);
  assert.match(String(canaryPage(views, viewFor(views, "packs skribb tab growth")!, false)), /Signups by archetype/);
  assert.match(String(canaryPage(views, viewFor(views, "packs skribb tab accounts")!, false)), /Domain only/);

  // Stale envelope surfaces warning while keeping data visible
  const stalePack = skribbCanaryPack({
    runtime: "hosted",
    envelope: { state: "stale", data: snap, fetchedAt: NOW - 60_000, error: "Upstream timeout" },
    now: NOW,
  });
  const staleViews = workspace("Stale", [stalePack], home);
  const staleHtml = String(canaryPage(staleViews, staleViews.get("packs skribb")!, false));
  assert.match(staleHtml, /Upstream timeout/);
  assert.match(staleHtml, /rayru\.skribb\.no/);

  // Contributions feed notifications
  const notes = projectNotifications([
    skribbContributions({ runtime: "hosted", envelope: { state: "ok", data: snap, fetchedAt: NOW }, now: NOW }),
  ]);
  assert.ok(notes.some((n) => n.tag === "skribb:startup:rayru-1" && n.tone === "bad"));
  assert.ok(notes.some((n) => n.tag === "skribb:job:reader-digest-weekly" && n.tone === "bad"));
  assert.ok(notes.some((n) => n.tag === "skribb:checks" && n.tone === "warn"));
});

test("Skribb integrates with CanaryHost, two-click POST /act, MCP, and search", async () => {
  const db = openDb({ path: ":memory:" });
  const snap = sampleSnapshot();
  const calls: { method: string; url: string; body?: string; auth?: string | null }[] = [];
  const binding: ServiceBinding = {
    async fetch(input, init) {
      const url = typeof input === "string" ? input : input.url;
      calls.push({
        method: init?.method ?? "GET",
        url,
        body: typeof init?.body === "string" ? init.body : undefined,
        auth: new Headers(init?.headers).get("authorization"),
      });
      return new Response(JSON.stringify({ ok: true, message: "Applied" }), { status: 200 });
    },
  };
  const client = createSkribbClient({ binding, env: { SKRIBB_OPS_SECRET: "ops-secret-1234" }, now: () => NOW });
  let mutated = 0;
  const host = await createCanaryHost({
    repos: ["owner/skribb"],
    owners: "owner",
    now: () => NOW,
    extraPacks: () => [
      skribbCanaryPack({
        runtime: "hosted",
        envelope: { state: "ok", data: snap, fetchedAt: NOW },
        now: NOW,
      }),
    ],
  });
  const app = createCanary(
    (_, q) => q,
    hostedAccessAuth(async (req) => ({ email: req.headers.get("x-user") ?? "" })),
    host.current(),
    undefined,
    { db: db.DB, handle: createSkribbActionHandler(client, async () => { mutated++; }) },
    host,
  );

  // Account page renders two-click confirmation automatically via pack defaultClicks
  const acctHtml = await (
    await app.request("https://dovre.example.com/?q=packs+skribb+show+acct-ola", {
      headers: { "x-user": "alice@example.com" },
    })
  ).text();
  assert.match(acctHtml, /Pause account/);
  assert.match(acctHtml, /class="confirm"/);

  // POST /act calls service binding with bearer auth and audits actor
  const toggleBody = new URLSearchParams({
    command: "packs skribb show acct-ola",
    actionId: "toggle-ola",
    op: "skribb.account.toggle",
    version: "active:2026-12-26T09:00:00Z",
    field_status: "paused",
    field_reason: "manual review",
  });
  const res = await app.request("https://dovre.example.com/act", {
    method: "POST",
    headers: {
      "x-user": "alice@example.com",
      origin: "https://dovre.example.com",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: toggleBody,
  });
  assert.equal(res.status, 303);
  assert.equal(mutated, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://service.internal/ops/accounts/ola/status");
  assert.equal(calls[0]!.auth, "Bearer ops-secret-1234");
  assert.deepEqual(JSON.parse(calls[0]!.body!), { status: "paused", reason: "manual review" });

  const logged = await recentActions(db.DB, 5);
  assert.equal(logged[0]!.ok, 1);
  assert.equal(logged[0]!.kind, "skribb.account.toggle");
  assert.equal(logged[0]!.actor, "alice@example.com");

  // Stale optimistic version is refused before reaching service binding
  const staleRes = await app.request("https://dovre.example.com/act", {
    method: "POST",
    headers: {
      "x-user": "alice@example.com",
      origin: "https://dovre.example.com",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ ...Object.fromEntries(toggleBody), version: "old" }),
  });
  assert.equal(staleRes.status, 303);
  assert.match(staleRes.headers.get("location") ?? "", /act=err/);
  assert.equal(calls.length, 1);

  // MCP exposes read-only tools only (never mutating writes)
  const tools = listCanaryMcpTools(host.current());
  assert.ok(tools.some((t) => t.name.includes("skribb") && t.readOnly === true));
  assert.ok(!tools.some((t) => t.name.includes("retry") || t.name.includes("toggle") || t.name.includes("invite")));

  // Search finds accounts and startups
  const hits = searchCanaryWorkspace(host.current(), "kari");
  assert.ok(hits.some((h) => h.command === "packs skribb show acct-kari"));
  const startupHits = searchCanaryWorkspace(host.current(), "rayru");
  assert.ok(startupHits.some((h) => h.command === "packs skribb show startup-rayru-1"));
});
