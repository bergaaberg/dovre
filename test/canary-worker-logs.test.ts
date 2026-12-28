/** Logs in 2.0: the queries sent to Cloudflare, what comes back made safe, and its pages in a hosted Worker. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { createHostedActionHandler } from "../src/canary/hosted-actions.ts";
import { openView, viewFor, workspace, type Workspace } from "../src/canary/pack.ts";
import { projectHomeViews } from "../src/canary/projections.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createLogsReader, logsPack, searchLogs } from "../src/canary/worker-logs.ts";
import { blank, shown } from "../src/canary/worker-logs/blank.ts";
import { commandOf, pageOf, textOf, wordOf } from "../src/canary/worker-logs/commands.ts";
import { eventOf, groupErrors } from "../src/canary/worker-logs/observability.ts";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const RAY = "a708f488cdda569d";
type Body = { view: string; timeframe: { from: number; to: number }; dry: boolean; parameters: { filters: unknown[]; needle?: { value: string } } };

const ev = (o: { ago?: number; msg?: string; error?: string; level?: string; service?: string; req?: string; url?: string; status?: number; stack?: string; outcome?: string }) => ({
  timestamp: NOW - (o.ago ?? 0) * 60_000,
  $metadata: { service: o.service ?? "shop-web", level: o.level ?? "log", message: o.msg, error: o.error, requestId: o.req },
  $workers: { scriptName: o.service ?? "shop-web", outcome: o.outcome ?? "ok", requestId: o.req, event: o.url ? { request: { method: "GET", url: o.url }, response: { status: o.status } } : {} },
  source: { message: [o.msg ?? o.error], ...(o.stack ? { stack: o.stack } : {}) },
});
const events = (list: unknown[], count = list.length) => ({ success: true, result: { events: { count, events: list } } });
const counts = (by: Record<string, number>) => ({
  success: true,
  result: { calculations: [{ aggregates: Object.entries(by).map(([value, n]) => ({ value: n, count: n, groups: [{ key: "$metadata.service", value }] })) }] },
});

function cloudflare(reply: (body: Body) => unknown, status = 200) {
  const sent: { url: string; auth: string; body: Body }[] = [];
  const fetchFn: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init!.body)) as Body;
    sent.push({ url: String(url), auth: new Headers(init!.headers).get("authorization")!, body });
    return Response.json(reply(body), { status });
  };
  let clock = NOW;
  const reader = createLogsReader({ account: "acct1", token: "tok-secret", fetchFn, now: () => clock });
  return { reader, sent, later: (ms: number) => { clock += ms; } };
}

function space(reader: ReturnType<typeof createLogsReader>): Workspace {
  return workspace("t", [logsPack(reader, { timeZone: "Europe/Oslo" })], () => {
    const home = projectHomeViews([], { now: NOW, timeZone: "UTC" });
    return [home.now, home.today, home.needs];
  });
}
const open = async (w: Workspace, command: string) => {
  const { view, problem } = await openView(w, command);
  assert.ok(view, command);
  return { view, problem, text: JSON.stringify(view.blocks) };
};

test("a search text survives its command, whatever it holds", () => {
  for (const text of ["timeout", "/api/save", "D1_ERROR: no such column", "blåbær & «søk»", "0_2F", "_x", "+47 99", "a+b", "100%", "-v", "@me", "<b>"]) {
    const word = wordOf(text)!;
    assert.match(word, /^[a-zA-Z0-9][a-zA-Z0-9._@+-]*$/, text);
    assert.equal(textOf(word), text);
  }
  assert.equal(textOf("my_table"), "my_table", "typed by hand");
  assert.equal(wordOf("  "), undefined);
  assert.equal(wordOf("å".repeat(60)), undefined, "too long for a command");
});

test("every page's command opens that page, and nothing else does", () => {
  for (const p of [
    { page: "overview", window: "24h" }, { page: "overview", window: "1h" },
    { page: "worker", worker: "shop_web", show: "lines", window: "7d" }, { page: "worker", worker: "shop-web", show: "errors", window: "24h" },
    { page: "search", text: "a b/c", worker: "shop-web", window: "6h" }, { page: "search", text: "x", window: "24h" },
    { page: "request", id: RAY, window: "1h" },
  ] as const) assert.deepEqual(pageOf(commandOf(p)!), p);
  for (const bad of ["packs logs worker", "packs logs worker a/b", "packs logs request x", "packs logs search", "packs logs workers --window 90d", "packs logs show x", "packs db"]) assert.equal(pageOf(bad), undefined, bad);
});

test("Cloudflare is asked read-only for the window, the Worker and the text, and once for the same page", async () => {
  const { reader, sent, later } = cloudflare(() => events([]));
  await reader.lines({ worker: "shop-web", text: "time out" }, "6h");
  const { url, auth, body } = sent[0]!;
  assert.equal(url, "https://api.cloudflare.com/client/v4/accounts/acct1/workers/observability/telemetry/query");
  assert.equal(auth, "Bearer tok-secret");
  assert.equal(body.dry, true);
  assert.deepEqual(body.timeframe, { from: NOW - 6 * 3_600_000, to: NOW });
  assert.deepEqual(body.parameters.filters, [{ key: "$metadata.service", operation: "eq", type: "string", value: "shop-web" }]);
  assert.deepEqual(body.parameters.needle, { value: "time out", isRegex: false, matchCase: false });
  await reader.lines({ worker: "shop-web", text: "time out" }, "6h");
  assert.equal(sent.length, 1);
  later(16_000);
  await reader.lines({ worker: "shop-web", text: "time out" }, "6h");
  assert.equal(sent.length, 2);
});

test("a refusal says which permission is missing, a failure isn't remembered, and nothing shows the token", async () => {
  const refused = cloudflare(() => ({ success: false, errors: [{ message: "Authentication error" }] }), 403);
  const { problem, text } = await open(space(refused.reader), "packs logs");
  assert.match(problem!, /refused CF_API_TOKEN \(Authentication error\).*Workers Observability: Read/);
  assert.match(text, /Couldn't be read/);
  assert.doesNotMatch(text, /tok-secret|"Errors","value":"0"/);
  await refused.reader.overview("24h");
  assert.equal(refused.sent.length, 4);
  for (const [status, why] of [[429, /too many queries/], [500, /HTTP 500/]] as const) {
    const r = await cloudflare(() => ({}), status).reader.errors("shop-web", "1h");
    assert.ok(!r.ok && why.test(r.why));
  }
  const hangs = createLogsReader({ account: "a", token: "t", timeoutMs: 10, fetchFn: (_u, init) => new Promise((_, no) => init!.signal!.addEventListener("abort", () => no(init!.signal!.reason))) });
  // The timer behind AbortSignal.timeout doesn't hold the process open by itself.
  const hold = setTimeout(() => {}, 1000);
  const late = await hangs.errors("shop-web", "7d");
  clearTimeout(hold);
  assert.ok(!late.ok && /shorter window/.test(late.why));
});

test("without its settings, Logs says what to set and asks nothing", async () => {
  const w = space(createLogsReader({ account: "acct1", fetchFn: async () => assert.fail("asked") }));
  const { view, text } = await open(w, "packs logs");
  assert.match(text, /"Missing","value":"CF_API_TOKEN"/);
  assert.deepEqual(view.actions, []);
});

test("Workers with errors come first; errors that can't be counted aren't shown as none", async () => {
  const both = cloudflare((b) => counts(b.parameters.filters.length ? { "shop-web": 3, "only-errors": 1 } : { quiet: 900, "shop-web": 40 }));
  const w = space(both.reader);
  const { view } = await open(w, "packs logs");
  const table = view.blocks!.find((b) => b.kind === "table")!;
  assert.deepEqual(table.kind === "table" && table.rows.map((r) => [r.cells.name, r.cells.errors, r.cells.events, r.command]), [
    ["shop-web", "3", "40", "packs logs worker shop-web"],
    ["only-errors", "1", "1", "packs logs worker only-errors"],
    ["quiet", "0", "900", "packs logs worker quiet --show lines"],
  ]);
  for (const row of table.kind === "table" ? table.rows : []) assert.ok(viewFor(w, row.command!), row.command);

  const half = createLogsReader({ account: "a", token: "t", fetchFn: async (_u, init) => String(init!.body).includes("$metadata.error") ? Response.json({}, { status: 500 }) : Response.json(counts({ quiet: 9 })) });
  const { text } = await open(space(half), "packs logs");
  assert.match(text, /"errors":"—"/);
  assert.match(text, /HTTP 500/);
});

test("errors are grouped by what they say, with a stack and a way to the request", async () => {
  const stack = "TypeError: x is undefined\n    at save (worker.js:10:5)\n    at fetch (worker.js:2:1)";
  const { reader } = cloudflare(() => events([
    ev({ ago: 1, error: "D1_ERROR: no row 12 for kari@example.no", level: "error", req: "req-111", url: "https://shop.example/api/save?token=abc&x=1", status: 500 }),
    ev({ ago: 30, msg: "TypeError: x is undefined", level: "error", req: "req-333", stack, outcome: "exception" }),
    ev({ ago: 2, error: "D1_ERROR: no row 13 for ola@example.no", level: "error", req: "req-222" }),
  ], 400));
  const { view, text } = await open(space(reader), "packs logs worker shop-web --window 1h");
  const table = view.blocks!.find((b) => b.kind === "table")!;
  assert.ok(table.kind === "table");
  assert.equal(table.title, "Errors, from the newest 3 of 400");
  assert.equal(table.rows.length, 2);
  assert.deepEqual(table.rows[0]!.cells, { message: "D1_ERROR: no row 12 for [address]", times: "2", last: "28 Dec 12:59:00", first: "28 Dec 12:58:00", request: "GET /api/save?… → 500" });
  assert.equal(table.rows[0]!.command, "packs logs request req-111 --window 1h");
  assert.match(text, /at save \(worker\.js:10:5\)/);
  assert.doesNotMatch(text, /example\.no|token=abc/);
});

test("a request shows its lines in order, oldest first, and every Worker it went through", async () => {
  const { reader } = cloudflare(() => events([
    ev({ ago: 1, msg: "saved", req: RAY, service: "shop-api" }),
    ev({ ago: 2, msg: "in", req: RAY, url: "https://shop.example/", status: 200 }),
  ]));
  const { text } = await open(space(reader), `packs logs request ${RAY}`);
  assert.ok(text.indexOf('"message":"in"') < text.indexOf('"message":"saved"'));
  assert.match(text, /"Workers","value":"shop-web, shop-api"/);
  const none = await open(space(cloudflare(() => events([])).reader), `packs logs request ${RAY}`);
  assert.match(none.text, /Nothing logged/);
});

test("the search box opens a search, or the request when it's given a Ray ID", async () => {
  const to = async (command: string, text: string) => {
    const r = await searchLogs({ command, actionId: "search", op: "logs.search", version: "read-only", fields: { text } }, {} as never, {} as never);
    return r.redirect ? new URL(r.redirect, "http://x").searchParams.get("q") : r.message;
  };
  assert.equal(await to("packs logs", "no such column"), "packs logs search no+such+column");
  assert.equal(await to("packs logs worker shop-web --window 7d", "/api"), "packs logs search 0__2Fapi --worker shop-web --window 7d");
  assert.equal(await to("packs logs", RAY), `packs logs request ${RAY}`);
  assert.equal(await to("packs logs", `${RAY}-OSL`), `packs logs request ${RAY}`);
  assert.match((await to("packs logs", "å".repeat(100)))!, /too long/);
  const off = await createHostedActionHandler({ owners: "o" })({ command: "packs logs", actionId: "search", op: "logs.search", version: "", fields: {} }, {} as never, {} as never);
  assert.equal(off.ok, false);
});

test("secrets are blanked, and what validators refuse still reads as it was", () => {
  const said = blank('auth failed: Authorization: Bearer abcdefghijklmnop1234 {"password":"hunter2","n":1} ghp_abcdefghijklmnop api_key=zzz a@b.no', 500);
  assert.doesNotMatch(said, /abcdefgh|hunter2|zzz|a@b/);
  assert.match(said, /"n":1/);
  assert.equal(shown("fetched data: <b style=x> 5 < 6", 100), "fetched data： ‹b style＝x> 5 < 6");
  assert.equal(shown("", 10), "—");
  assert.equal(groupErrors([eventOf(null), eventOf({ $metadata: 7, source: [] })]).length, 1, "odd events don't break the page");
});

const HOSTILE = '<script>alert(1)</script> javascript:alert(1) "><img src=x onerror=alert(1)> \u202e\u0007 style=x';

test("hostile log lines come out inert on every page, in both modes", async (t) => {
  if (!existsSync("dist/canary/resolve.wasm")) return t.skip("dist/canary/resolve.wasm not built (run pnpm canary:build first)");
  const bad = ev({ msg: HOSTILE, level: HOSTILE, service: HOSTILE, req: HOSTILE, url: `https://x/${HOSTILE}`, outcome: HOSTILE, stack: `${HOSTILE}\n  at ${HOSTILE}` });
  const { reader } = cloudflare((b) => (b.view === "events" ? events([bad, null, 7, {}]) : counts({ [HOSTILE]: 2 })));
  const app = createWorkspaceApp(resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"))), "secret", space(reader), undefined, { handle: searchLogs });
  const headers = { cookie: "dovre_canary=secret" };
  for (const q of ["packs logs", "packs logs worker shop-web", "packs logs worker shop-web --show lines", `packs logs search ${wordOf(HOSTILE.slice(0, 40))} --window 7d`, `packs logs request ${RAY}`]) {
    for (const mode of ["", "&mode=terminal"]) {
      const res = await app.request(`http://localhost/?q=${encodeURIComponent(q)}${mode}`, { headers });
      const body = await res.text();
      assert.equal(res.status, 200, q);
      assert.doesNotMatch(body, /<script>alert|<img src=x|href="javascript:|couldn&#39;t be read/, q);
    }
  }
});
