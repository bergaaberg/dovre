import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { planLaunch, workerIn, writeLaunch } from "../scripts/launchpad.ts";
import { appsFromEnv, createAppsReader, launchpadContributions, launchpadPack } from "../src/canary/launchpad.ts";
import { createNotifier } from "../src/canary/notifications.ts";
import { workspace, type Workspace } from "../src/canary/pack.ts";
import { projectHomeViews } from "../src/canary/projections.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { resolver } from "../src/canary/resolve.ts";

const NOW = Date.UTC(2026, 11, 27, 12);
const fine = { health: async () => ({ tone: "ok", summary: "All good" }), ops: async () => ({ metrics: [{ label: "Orders", value: 12 }], alerts: [] }) };

async function space(env: object, reads = 1): Promise<Workspace> {
  const reader = createAppsReader(appsFromEnv(env), { now: () => NOW, timeoutMs: 20 });
  let apps = await reader.read();
  for (let i = 1; i < reads; i++) apps = await reader.read();
  const pack = launchpadPack(apps, NOW);
  return workspace("t", [pack], () => {
    const home = projectHomeViews([pack.contributions!], { now: NOW, timeZone: "UTC" });
    return [home.now, home.today, home.needs];
  });
}

test("apps come from APP_ bindings and URLs, and nothing else", () => {
  const env = {
    APP_SHOP_FLOOR: fine,
    APP_NOTES_URL: "https://notes.example.com/_dovre/",
    APP_NOTES_TOKEN: "t",
    APP_SHOP_FLOOR_URL: "https://other.example.com",
    APP_EMPTY_URL: " ",
    APP_LABEL: "just text",
    OTHER_SERVICE: fine,
    app_lower: fine,
  };
  assert.deepEqual(appsFromEnv(env).map(({ id, name, via }) => ({ id, name, via })), [
    { id: "notes", name: "Notes", via: "notes.example.com" },
    { id: "shop-floor", name: "Shop Floor", via: "APP_SHOP_FLOOR" },
  ]);
});

test("HTTP apps get the token over https only, and redirects aren't followed", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const answer = (status: number): typeof fetch => async (url, init) => {
    calls.push({ url: String(url), init: init! });
    return status === 200 ? Response.json(String(url).endsWith("/health") ? await fine.health() : await fine.ops()) : new Response(null, { status });
  };
  const read = async (url: string, status = 200) =>
    (await createAppsReader(appsFromEnv({ APP_X_URL: url, APP_X_TOKEN: "tok" }, answer(status))).read())[0]!;

  const ok = await read("https://x.example.com/_dovre/");
  assert.equal(ok.last?.health.tone, "ok");
  assert.deepEqual(calls.map((c) => c.url).sort(), ["https://x.example.com/_dovre/health", "https://x.example.com/_dovre/ops"]);
  assert.equal(new Headers(calls[0]!.init.headers).get("authorization"), "Bearer tok");
  assert.equal(calls[0]!.init.redirect, "manual");

  assert.match((await read("https://x.example.com", 302)).error!, /HTTP 302/);
  assert.match((await read("https://x.example.com", 401)).error!, /refused APP_X_TOKEN/);
  assert.equal((await read("http://localhost:8787")).error, undefined);
  const sent = calls.length;
  for (const bad of ["http://x.example.com", "not a url", "file:///etc/passwd"]) assert.match((await read(bad)).error!, /must be an https address/);
  assert.equal(calls.length, sent, "nothing is sent to an address that isn't allowed");
});

test("a missed read keeps the last answer; the second one says the app isn't answering, once", async () => {
  let up = true;
  const app = { ...fine, health: async () => { if (!up) throw new Error("boom"); return fine.health(); } };
  const reader = createAppsReader(appsFromEnv({ APP_X: app }), { now: () => NOW });
  const notifier = createNotifier();
  const look = async () => {
    const apps = await reader.read();
    return { apps, rings: notifier.observe([launchpadContributions(apps, NOW)]) };
  };
  assert.equal((await look()).rings.length, 0);
  up = false;
  const blip = await look();
  assert.equal(blip.rings.length, 0);
  assert.equal(blip.apps[0]!.last?.figures?.metrics[0]!.value, "12");
  assert.equal(launchpadPack(blip.apps, NOW).entries[0]!.group, "Running");
  const down = await look();
  assert.deepEqual(down.rings.map((r) => r.title), ["Not answering: X: not answering"]);
  assert.match(JSON.stringify(launchpadPack(down.apps, NOW).entries[0]!.blocks), /from its last answer/);
  assert.equal((await look()).rings.length, 0);
  up = true;
  assert.equal((await look()).apps[0]!.error, undefined);
});

test("an app that hangs, one with no Ops and one with odd answers each say so, beside the rest", async () => {
  const w = await space({
    APP_FINE: fine,
    APP_HANGS: { health: () => new Promise(() => {}), ops: fine.ops },
    APP_NONE: {},
    APP_ODD: { health: async () => "yes", ops: fine.ops },
    APP_HALF: { health: fine.health, ops: async () => { throw new Error("no figures today"); } },
  }, 2);
  const text = (id: string) => JSON.stringify(w.get(`packs launchpad show ${id}`)!.blocks);
  assert.match(text("fine"), /"Fine"/);
  assert.match(text("hangs"), /No answer in 0.02 seconds/);
  assert.match(text("none"), /no health\(\)\. Does it export Ops, and does APP_NONE name that entrypoint/);
  assert.match(text("odd"), /can't read/);
  assert.match(text("half"), /no figures today/);
  assert.match(w.get("packs launchpad")!.summary, /5 apps · 3 to look at/);
  assert.equal(w.get("needs")!.sections[0]!.rows.length, 3);
});

test("alerts that need somebody reach Now under their own name, not as failed CI", async () => {
  const w = await space({
    APP_SHOP: {
      health: async () => ({ tone: "bad", summary: "Queue stuck" }),
      ops: async () => ({ metrics: [], alerts: [
        { id: "q", tone: "bad", title: "Queue stuck for 2 h" },
        { id: "q", tone: "bad", title: "same id" },
        { id: "n", tone: "neutral", title: "New version out" },
      ] }),
    },
  });
  const now = JSON.stringify(w.get("now"));
  assert.match(now, /Shop: Queue stuck for 2 h/);
  assert.match(now, /"Problem"/);
  assert.doesNotMatch(now, /CI failed|New version|same id/);
});

const HOSTILE = '<script>alert(1)</script> javascript:alert(1) "><img src=x onerror=alert(1)> \u202e style=x';

test("a hostile app comes out inert and can't take the workspace down", async (t) => {
  const evil = {
    health: async () => ({ tone: "constructor", summary: HOSTILE }),
    ops: async () => ({
      metrics: [{ label: HOSTILE, value: HOSTILE }, null, 7, { label: "", value: "x" }, ...Array(200).fill({ label: "a", value: "b" })],
      alerts: [{ id: HOSTILE, tone: "bad", title: HOSTILE }, { title: "x".repeat(5000), tone: "warn" }, "no"],
    }),
  };
  // Taking one bad piece out leaves another behind, which the validators refuse.
  const nested = { health: async () => ({ tone: "ok", summary: "<<b>script>alert(1)" }), ops: fine.ops };
  const w = await space({ APP_EVIL: evil, APP_NESTED: nested, APP_FINE: fine });
  assert.match(JSON.stringify(w.get("packs launchpad show nested")), /can't be shown/);
  assert.match(JSON.stringify(w.get("packs launchpad show fine")), /All good/);

  if (!existsSync("dist/canary/resolve.wasm")) return t.skip("dist/canary/resolve.wasm not built (run pnpm canary:build first)");
  const engine = resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")));
  const app = createWorkspaceApp(engine, "secret", w);
  const cookie = "dovre_canary=secret";
  for (const q of ["packs launchpad", "packs launchpad show evil", "now", "needs"]) {
    for (const mode of ["", "&mode=terminal"]) {
      const res = await app.request(`http://localhost/?q=${encodeURIComponent(q)}${mode}`, { headers: { cookie } });
      assert.equal(res.status, 200, q);
      const page = await res.text();
      assert.match(page, /Launchpad/);
      assert.doesNotMatch(page, /<script>alert|javascript:alert|<img src=x/);
    }
  }
});

test("Launchpad with no apps says how to start one", async () => {
  const page = JSON.stringify((await space({})).get("packs launchpad"));
  assert.match(page, /No apps are connected yet/);
  assert.match(page, /pnpm launchpad new/);
});

function temp(run: (dir: string) => void | Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "launchpad-"));
    try {
      await run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test("new writes an app that isn't public, whose answers Launchpad reads", temp(async (root) => {
  const dir = join(root, "shop-floor");
  const plan = planLaunch({ mode: "new", dir, name: 'Shop "Floor"', about: "Orders: today" });
  writeLaunch(dir, plan.files);
  for (const f of ["package.json", "wrangler.jsonc", ".gitignore", "AGENTS.md", "CLAUDE.md", "docs/ARCHITECTURE.md", "src/index.ts", "src/dovre.ts", "pnpm-workspace.yaml"]) {
    assert.ok(existsSync(join(dir, f)), f);
  }
  assert.deepEqual(Object.values(plan.files).filter((f) => /\{\{\w+\}\}/.test(f)), []);
  assert.deepEqual(workerIn(dir), { name: "shop-floor", main: "src/index.ts" });
  assert.match(plan.files["wrangler.jsonc"]!, /"workers_dev": false/);
  const peak = parse(plan.files["peak.yaml"]!);
  assert.equal(peak.name, 'Shop "Floor"');
  assert.deepEqual(peak.runs.workers, ["shop-floor"]);
  assert.match(plan.next.at(-1)!, /"binding": "APP_SHOP_FLOOR", "service": "shop-floor", "entrypoint": "Ops"/);

  const ops = await import(pathToFileURL(join(dir, "src/ops.ts")).href);
  const [status] = await createAppsReader(appsFromEnv({ APP_SHOP_FLOOR: ops })).read();
  assert.equal(status!.error, undefined);
  assert.equal(status!.last!.figuresError, undefined);
  assert.throws(() => planLaunch({ mode: "new", dir }), /isn't empty/);
}));

test("adopt keeps what's there and reads the Worker's own name", temp((dir) => {
  writeFileSync(join(dir, "wrangler.jsonc"), '{\n // "name": "old",\n "name": "shop-web", /* x */ "main": "server/index.ts", "vars": {"U": "https://a.example/,}"},\n}');
  writeFileSync(join(dir, "tsconfig.json"), "{}");
  writeFileSync(join(dir, "AGENTS.md"), "mine");
  const plan = planLaunch({ mode: "adopt", dir, id: "shop" });
  writeLaunch(dir, plan.files);
  assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), "mine");
  assert.deepEqual(plan.kept, ["AGENTS.md"]);
  assert.ok(!("package.json" in plan.files) && !("src/index.ts" in plan.files));
  assert.match(plan.files["src/dovre.ts"]!, /WorkerEntrypoint/);
  assert.match(plan.next.join("\n"), /server\/index\.ts/);
  assert.match(plan.next.at(-1)!, /"binding": "APP_SHOP", "service": "shop-web"/);
  const again = planLaunch({ mode: "adopt", dir, id: "shop" });
  assert.deepEqual(again.files, {});
}));

test("adopt never pairs its entrypoint with an ops.ts of yours", temp((dir) => {
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/ops.ts"), "export const mine = 1;");
  writeFileSync(join(dir, "tsconfig.json"), "{}");
  writeFileSync(join(dir, "wrangler.toml"), 'name = "api"\nmain = "src/index.ts"\n[[d1_databases]]\nname = "db"\n');
  assert.deepEqual(workerIn(dir), { name: "api", main: "src/index.ts" });
  const plan = planLaunch({ mode: "adopt", dir, id: "api" });
  assert.ok(!("src/dovre.ts" in plan.files));
  assert.match(plan.next[0]!, /src\/ops\.ts is already there/);
}));

test("an adopted app that isn't a Worker answers over HTTP, to whoever has the token", temp(async (dir) => {
  writeFileSync(join(dir, "tsconfig.json"), "{}");
  const plan = planLaunch({ mode: "adopt", dir, id: "home-api" });
  writeLaunch(dir, plan.files);
  assert.match(plan.next.at(-1)!, /APP_HOME_API_URL/);
  const { dovre } = await import(pathToFileURL(join(dir, "src/dovre.ts")).href);
  const get = (path: string, token?: string) =>
    new Request(`https://a.example${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  assert.equal(await dovre(get("/"), "s"), undefined);
  assert.equal((await dovre(get("/_dovre/health"), "s")).status, 404);
  assert.equal((await dovre(get("/_dovre/health", "wrong"), "s")).status, 404);
  assert.equal((await dovre(get("/_dovre/health", "undefined"), undefined)).status, 404);
  const fetchFn: typeof fetch = async (url, init) => dovre(new Request(url as string, init), "s");
  const [status] = await createAppsReader(appsFromEnv({ APP_HOME_API_URL: "https://a.example/_dovre", APP_HOME_API_TOKEN: "s" }, fetchFn)).read();
  assert.equal(status!.error, undefined);
  assert.equal(status!.last!.health.tone, "neutral");
}));

test("adopt adds only documents where there's no TypeScript, and odd ids are refused", temp((dir) => {
  const plan = planLaunch({ mode: "adopt", dir, id: "py" });
  assert.deepEqual(Object.keys(plan.files).sort(), ["AGENTS.md", "CLAUDE.md", "docs/ARCHITECTURE.md", "peak.yaml"]);
  assert.match(plan.next[0]!, /no tsconfig\.json/);
  for (const id of ["1app", "a--b", "../x", ""]) assert.throws(() => planLaunch({ mode: "adopt", dir, id }), /can't be an app's id/);
  assert.throws(() => planLaunch({ mode: "adopt", dir: join(dir, "nope") }), /doesn't exist/);
}));
