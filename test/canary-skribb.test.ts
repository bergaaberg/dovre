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
  accountsOf,
  adaptSkribbRpc,
  createSkribbActionHandler,
  createSkribbClient,
  parseSnapshot,
  type ReportName,
  SKRIBB_SETTINGS,
  skribbCanaryPack,
  skribbContributions,
  type SkribbSnapshot,
} from "../src/canary/skribb.ts";
import { canaryPage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";
import { actingAs } from "../src/actor.ts";
import { at, NOW, reports } from "./skribb-ops.ts";

/** Every report as read, with `over` in place of some: another answer, or `{ error }` for a failed one. */
function snapshot(over: Partial<Record<ReportName, unknown>> = {}): SkribbSnapshot {
  const all = Object.fromEntries(Object.entries({ ...reports(), ...over }).map(([k, v]) => [k, isError(v) ? v : { data: v }]));
  return parseSnapshot(JSON.parse(JSON.stringify({ generatedAt: at(0), reports: all })), NOW);
}
const isError = (v: unknown) => typeof v === "object" && v !== null && "error" in v;

const TABS = ["packs skribb", ...["health", "accounts", "revenue", "growth", "domains"].map((t) => `packs skribb tab ${t}`)];

function open(snap: SkribbSnapshot) {
  const views = workspace("Hosted", [skribbCanaryPack({ runtime: "hosted", envelope: { state: "ok", data: snap, fetchedAt: NOW }, now: NOW })], home);
  return {
    views,
    html: (command: string) => {
      const view = viewFor(views, command);
      assert.ok(view, `Missing view for ${command}`);
      return String(canaryPage(views, view, false));
    },
    /** A table's rows as text, by its title or its section's. */
    rows: (command: string, title: string): string[][] => {
      const tables = (viewFor(views, command)?.blocks ?? []).flatMap((b) => (b.kind === "section" ? b.blocks.map((x) => ({ ...x, title: x.title ?? b.title })) : [b]));
      const t = tables.find((b) => b.kind === "table" && b.title?.startsWith(title));
      assert.ok(t?.kind === "table", `No table ${title} on ${command}`);
      return t.rows.map((r) => t.columns.map((c) => r.cells[c.key] ?? ""));
    },
    metric: (command: string, label: string) =>
      (viewFor(views, command)?.blocks ?? []).flatMap((b) => (b.kind === "metrics" ? b.items : [])).find((i) => i.label === label),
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

test("skribbCanaryPack stays off locally and draws all six tabs hosted", () => {
  const localPack = skribbCanaryPack({ runtime: "local", envelope: { state: "ok", data: snapshot(), fetchedAt: NOW }, env: { SKRIBB_OPS_SECRET: "secret-value-1234" } });
  const localViews = workspace("Local", [localPack], home);
  const localHtml = String(canaryPage(localViews, localViews.get("packs skribb")!, false));
  assert.match(localHtml, /hosted-only/);
  assert.match(localHtml, /••••1234/);
  assert.doesNotMatch(localHtml, /secret-value-1234/);
  assert.doesNotMatch(localHtml, /action="\/act"/);

  const { views, html } = open(snapshot());
  assert.equal(views.defaultClicks.get("skribb.account.toggle"), "twice");
  for (const tab of TABS) {
    const page = html(tab);
    assert.match(page, /class="cx-tabs-bar"/);
    assert.doesNotMatch(page, /\sstyle="/i);
    assert.doesNotMatch(page, /Couldn&#39;t be read|shape this page/, tab);
  }
  assert.match(html("packs skribb tab revenue"), /MRR at the end of each month/);
  assert.match(html("packs skribb tab growth"), /Wanted a domain/);
  assert.match(html("packs skribb tab domains"), /fjordkaffe\.no/);

  const stale = skribbCanaryPack({ runtime: "hosted", envelope: { state: "stale", data: snapshot(), fetchedAt: NOW - 60_000, error: "Upstream timeout" }, now: NOW });
  const staleViews = workspace("Stale", [stale], home);
  assert.match(String(canaryPage(staleViews, staleViews.get("packs skribb")!, false)), /Upstream timeout/);
});

test("each report fails on its own: its tab says so, the rest stay, and nothing turns into a zero", () => {
  const tabOf: Record<ReportName, string> = {
    oversikt: "packs skribb", helse: "packs skribb tab health", skribenter: "packs skribb tab accounts",
    inntekt: "packs skribb tab revenue", vekst: "packs skribb tab growth", domener: "packs skribb tab domains",
  };
  for (const [name, own] of Object.entries(tabOf)) {
    const { html } = open(snapshot({ [name]: { error: `${name} is down` } }));
    for (const tab of TABS) {
      if (tab === own || tab === "packs skribb") assert.match(html(tab), new RegExp(`${name} is down`), `${name} on ${tab}`);
      else assert.doesNotMatch(html(tab), new RegExp(`${name} is down`), `${name} on ${tab}`);
    }
  }

  // An answer of a shape nobody expected, and one with every area failed, are said in place too.
  for (const name of Object.keys(tabOf) as ReportName[]) {
    const odd = open(snapshot({ [name]: { at: at(0) } }));
    for (const tab of TABS) odd.html(tab);
  }

  const noRevenue = open(snapshot({ inntekt: { error: "No answer in 7 seconds." } }));
  assert.equal(noRevenue.metric("packs skribb", "Paying accounts")?.value, "—");
  assert.equal(noRevenue.metric("packs skribb tab accounts", "Paying")?.value, "—");
  assert.ok(noRevenue.rows("packs skribb tab accounts", "Every account").every((r) => r[3] === "Unknown"));

  // Without Domains, an account with no publication isn't called empty.
  const noDomains = accountsOf(snapshot({ domener: { error: "down" } }))!;
  assert.equal(noDomains.find((a) => a.id === "kari")!.type, undefined);
});

test("the client keeps the last good answer of a failed report and asks for Growth every quarter", async () => {
  let clock = NOW;
  let down = false;
  const asked: string[] = [];
  const all = reports();
  const ops = Object.fromEntries(Object.keys(all).map((name) => [name, async () => {
    asked.push(name);
    if (down && name === "helse") throw new Error("Network connection lost.");
    return all[name as ReportName];
  }]));
  const client = createSkribbClient({ binding: adaptSkribbRpc(ops, { now: () => clock }), now: () => clock });
  const first = await client.fetchSnapshot();
  assert.ok(first.state === "ok");
  assert.equal(asked.length, 6);

  asked.length = 0;
  down = true;
  clock += 5 * 60_000;
  const second = await client.fetchSnapshot({ data: first.data, fetchedAt: NOW });
  assert.ok(second.state === "ok");
  assert.ok(!asked.includes("vekst"));
  assert.equal(second.data.reports.helse.error, "Network connection lost.");
  assert.equal(second.data.reports.helse.data?.standing, 2);
  const { html } = open(second.data);
  assert.match(html("packs skribb tab health"), /Health is from 11:05/);
  assert.match(html("packs skribb tab health"), /Startups that stopped/);
  const said = skribbContributions({ runtime: "hosted", envelope: second, now: clock });
  assert.equal(said.stale, true);
  assert.ok(said.attention!.length > 0);

  asked.length = 0;
  clock += 11 * 60_000;
  await client.fetchSnapshot({ data: second.data, fetchedAt: clock });
  assert.ok(asked.includes("vekst"));
});

test("accounts are typed, joined to what they pay for, and filtered", () => {
  const byId = Object.fromEntries(accountsOf(snapshot())!.map((a) => [a.id, a]));
  assert.equal(byId.kari!.type, "domain-only");
  assert.equal(byId.tom!.type, "domain-only");
  assert.equal(byId.borte!.type, "bare");
  assert.equal(byId.borte!.status, "deleted");
  assert.equal(byId.per!.status, "paused");
  assert.equal(byId.fjord!.paying?.ore, 31_200);
  assert.equal(byId.liv!.paying, null);

  const { rows, html, views } = open(snapshot());
  assert.match(html("packs skribb tab accounts"), /Site or publication/);
  assert.deepEqual(rows("packs skribb accounts --type domain-only", "Every account").map((r) => r[0]), ["Tom Strand", "Kari Hansen"]);
  assert.deepEqual(rows("packs skribb accounts --type domain-only --view paying", "Every account").map((r) => r[0]), ["Kari Hansen"]);
  assert.deepEqual(rows("packs skribb accounts --view quiet", "Every account").map((r) => r[0]), ["Liv Berg"]);
  assert.equal(viewFor(views, "packs skribb accounts --type nonsense"), undefined);

  // Once Skribb says what a publication is for, the types split.
  const told = reports().skribenter;
  assert.ok("data" in told.roster);
  const intent: Record<string, object> = { ola: { productIntent: "publikasjon" }, fjord: { productIntent: "nettbutikk" }, ny: { hasPageTree: true }, per: { productIntent: "nyhetsbrev" }, liv: { house: true } };
  for (const w of told.roster.data) w.publications = w.publications.map((p) => ({ ...p, ...intent[w.id] }));
  const types = Object.fromEntries(accountsOf(snapshot({ skribenter: told }))!.map((a) => [a.id, a.type]));
  assert.deepEqual([types.ola, types.fjord, types.ny, types.per, types.liv], ["publication", "shop", "website", "newsletter", "house"]);
});

test("an account's page offers only the write that changes something", () => {
  const { views } = open(snapshot());
  const labels = (id: string) => viewFor(views, `packs skribb show acct-${id}`)?.actions?.map((a) => a.label) ?? [];
  assert.deepEqual(labels("ola"), ["Pause account"]);
  assert.deepEqual(labels("per"), ["Resume account"]);
  assert.deepEqual(labels("borte"), []);
});

test("hostile text from Skribb stays text on every tab and account", () => {
  const evil = `<script>alert(1)</script>"><img src=x onerror=alert(1)> javascript:alert(1)`;
  const poison = (v: unknown, key = ""): unknown =>
    Array.isArray(v) ? v.map((x) => poison(x, key))
      : typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, poison(x, k)]))
        : typeof v === "string" && !/At$|^at$|^(id|writerId|state|kind|month|day|status|since|from|until)$/.test(key) ? `${v} ${evil}` : v;
  const { html, views } = open(snapshot(poison(reports()) as Record<ReportName, unknown>));
  for (const command of [...TABS, ...[...views.keys()].filter((c) => c.includes(" show acct-"))]) {
    const page = html(command);
    assert.doesNotMatch(page, /<script>alert|<img|href="javascript|onerror=alert\(1\)>/i, command);
    assert.doesNotMatch(page, /shape this page/, command);
  }
});

test("Now hears of stopped startups, late and failing jobs and checks, not of jobs too new to judge", () => {
  const notes = projectNotifications([skribbContributions({ runtime: "hosted", envelope: { state: "ok", data: snapshot(), fetchedAt: NOW }, now: NOW })]);
  assert.deepEqual(notes.map((n) => n.tag).sort(), ["skribb:checks", "skribb:job:account-hard-delete", "skribb:job:reader-digest-weekly", "skribb:startup:ny"]);
  const down = skribbContributions({ runtime: "hosted", envelope: { state: "ok", data: snapshot({ helse: { error: "down" } }), fetchedAt: NOW }, now: NOW });
  assert.equal(down.stale, true);
  assert.equal(down.attention, undefined);
});

test("the RPC adapter reads what it can and writes only as the signed-in operator", async () => {
  const writes: unknown[][] = [];
  let outcome = "ok";
  const ops = {
    helse: async () => reports().helse,
    vekst: () => new Promise(() => {}),
    skribenter: async () => { throw new TypeError('The RPC receiver does not implement the method "skribenter".'); },
    suspender: async (...args: unknown[]) => { writes.push(args); return { outcome }; },
  };
  const client = createSkribbClient({ binding: adaptSkribbRpc(ops, { now: () => NOW, readMs: 20 }), now: () => NOW });
  const read = await client.fetchSnapshot();
  assert.ok(read.state === "ok");
  assert.equal(read.data.reports.helse.error, undefined);
  assert.match(read.data.reports.vekst.error!, /No answer/);
  assert.match(read.data.reports.skribenter.error!, /doesn't have this report/);
  assert.match(read.data.reports.domener.error!, /doesn't have this report/);

  assert.equal((await client.setAccountStatus("ola", "paused")).state, "error");
  assert.equal(writes.length, 0);
  const asAlice = <T>(run: () => Promise<T>) => actingAs({ email: "Alice@example.com" }, run);
  assert.equal((await asAlice(() => client.setAccountStatus("ola", "paused"))).state, "ok");
  assert.deepEqual(writes, [["alice@example.com", { writerId: "ola" }]]);
  outcome = "denied";
  const refused = await asAlice(() => client.setAccountStatus("ola", "paused"));
  assert.ok(refused.state === "error");
  assert.match(refused.error, /operator list/);

  const http: ServiceBinding = { fetch: async () => new Response("{}") };
  assert.equal(adaptSkribbRpc(http), http);
  assert.equal(adaptSkribbRpc(undefined), undefined);
});

test("Skribb integrates with CanaryHost, two-click POST /act, MCP, and search", async () => {
  const db = openDb({ path: ":memory:" });
  const snap = snapshot();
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
    actionId: "pause-ola",
    op: "skribb.account.toggle",
    version: "active",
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
  assert.deepEqual(JSON.parse(calls[0]!.body!), { status: "paused" });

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

  // Search finds accounts
  const hits = searchCanaryWorkspace(host.current(), "kari");
  assert.ok(hits.some((h) => h.command === "packs skribb show acct-kari"));
});
