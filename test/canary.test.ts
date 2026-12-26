import assert from "node:assert/strict";
import { test } from "node:test";
import { viewFor, workspace, type CanaryPack } from "../src/canary/pack.ts";
import { checkout } from "../src/canary/checkout.ts";
import { createCanary } from "../src/canary/app.ts";
import { catalog, plain } from "../src/canary/model.ts";

// The real parser runs in canary:test and workerd. Here exercise the host with canonical commands.
const app = createCanary((_, q) => q, "demo-token");
const headers = { cookie: "dovre_canary=demo-token" };

test("canary is local, needs a dedicated cookie and refuses all writes", async () => {
  for (const path of ["/", "/api/view", "/canary.css"]) {
    assert.equal((await app.request(path)).status, 404);
    assert.equal((await app.request("https://other.example" + path, { headers })).status, 404);
    assert.equal((await app.request(path, { headers, method: "POST" })).status, 404);
  }
  assert.equal((await app.request("/login?tk=wrong")).status, 404);
  const login = await app.request("/login?tk=demo-token");
  assert.equal(login.status, 303);
  assert.match(login.headers.get("set-cookie")!, /dovre_canary=demo-token;.*HttpOnly.*SameSite=Strict/i);
  assert.equal((await app.request("/", { headers: { cookie: "u_tk=demo-token" } })).status, 404);
});

test("every operation is reachable in both modes and returns its corresponding JSON view", async () => {
  const views = catalog();
  for (const [command, view] of views) {
    const q = new URLSearchParams({ q: command });
    const response = await app.request("/api/view?" + q, { headers });
    assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(view)));
    for (const section of view.sections) for (const row of section.rows) {
      if (row.command) assert.ok(views.has(row.command), row.command);
    }
    for (const mode of ["terminal", "workspace"]) {
      q.set("mode", mode);
      const page = await app.request("/?" + q, { headers });
      assert.equal(page.status, 200);
      const out = await page.text();
      assert.ok(out.includes('data-terminal="' + (mode === "terminal") + '"'));
      assert.ok(out.includes("q=" + encodeURIComponent(command).replaceAll("%20", "+") + "&amp;mode=" + (mode === "terminal" ? "workspace" : "terminal")));
    }
  }
  assert.match(plain(views.get("packs tasks show FJ-82")!), /Check the mobile menu/);
  assert.equal((await app.request("/api/view?q=unknown", { headers })).status, 400);
});

test("command search follows sidebar order, preserves mode and only offers catalog destinations", async () => {
  const commands = [...catalog().keys()].sort();
  for (const mode of ["workspace", "terminal"]) {
    const page = await app.request("/?q=today&mode=" + mode, { headers });
    assert.match(page.headers.get("content-security-policy")!, /script-src 'self';/);
    const out = await page.text();
    const links = [...out.matchAll(/role="option"[^>]+data-command="([^"]+)"\s+data-jump="([^"]*)" href="([^"]+)"/g)];
    assert.deepEqual(links.slice(0, 3).map(m => m[1]), ["now", "today", "packs"]);
    assert.deepEqual(links.map(m => m[1]).sort(), commands);
    const keys = links.map(m => m[2]).filter(Boolean);
    assert.equal(new Set(keys).size, keys.length);
    for (const [, command, , href] of links) {
      const url = new URL(href.replaceAll("&amp;", "&"), "http://localhost");
      assert.equal(url.searchParams.get("q"), command);
      assert.equal(url.searchParams.get("mode"), mode);
    }
  }
  assert.equal((await app.request("/canary.js")).status, 404);
  const script = await app.request("/canary.js", { headers });
  assert.match(script.headers.get("content-type")!, /javascript/);
  assert.ok((await script.text()).includes("keydown"));
});

test("inspector uses source order across packs, including mode changes and the return anchor", async () => {
  const page = async (url: string) => (await app.request(url.replaceAll("&amp;", "&"), { headers })).text();
  const today = await page("/?q=today");
  const task = await page(today.match(/id="record-packs-tasks-show-FJ-81" href="([^"]+)"/)![1]);
  assert.match(task, /data-return href="\/\?q=today&amp;mode=workspace#record-packs-tasks-show-FJ-81"/);
  assert.match(task, /data-step="-1" href="[^"]*FJ-82/);
  const next = task.match(/data-step="1" href="([^"]+)"/)![1];
  assert.match(next, /packs\+prs\+show\+checkout-415&amp;mode=workspace&amp;from=today/);
  const pr = await page(next);
  const terminal = await page(pr.match(/href="([^"]+)">Terminal<\/a>/)![1]);
  assert.match(terminal, /data-terminal="true"/);
  assert.match(terminal, /data-step="-1" href="[^"]*FJ-81&amp;mode=terminal&amp;from=today"/);
  assert.match(terminal, /href="[^"]*mode=workspace&amp;from=today">Workspace/);
});

test("inspector rejects unrelated or unsafe return hints and never wraps at a pack boundary", async () => {
  for (const from of ["", "packs prs", "https://untrusted.example/", "javascript:alert(1)", "<script>alert(1)</script>"]) {
    const out = await (await app.request("/?" + new URLSearchParams({ q: "packs tasks show FJ-82", from }), { headers })).text();
    assert.match(out, /data-return href="\/\?q=packs\+tasks&amp;mode=workspace#record-packs-tasks-show-FJ-82"/);
    assert.doesNotMatch(out, /data-step="-1"|untrusted\.example|javascript:alert|<script>alert/);
    assert.match(out, /class="cx-board"/);
  }
  const last = await (await app.request("/?q=packs+tasks+show+FJ-79", { headers })).text();
  assert.doesNotMatch(last, /data-step="1"/);
});

test("terminal renders consecutive result numbers with real, context-preserving fallback links", async () => {
  for (const view of catalog().values()) {
    const query = new URLSearchParams({ q: view.command, mode: "terminal" });
    const page = await app.request("/?" + query, { headers });
    const out = await page.text();
    const expected = view.sections.flatMap(s => s.rows.flatMap(r => r.command ? [r.command] : []));
    const rows = [...out.matchAll(/data-number="(\d+)" href="([^"]+)"/g)];
    assert.equal(rows.length, expected.length);
    for (const [i, [, n, href]] of rows.entries()) {
      const url = new URL(href.replaceAll("&amp;", "&"), "http://localhost");
      assert.equal(Number(n), i + 1);
      assert.equal(url.searchParams.get("mode"), "terminal");
      assert.equal(url.searchParams.get("q"), expected[i]);
      if (expected[i].includes(" show ")) assert.equal(url.searchParams.get("from"), view.command);
    }
    assert.match(out, /role="log"/);
    assert.match(out, /<form action="\/" method="get"/);
    assert.ok(out.includes('name="q"'));
  }
});

test("an invalid terminal command is not reflected in output or offered for recall", async () => {
  const input = "secret-text-which-must-not-appear";
  const page = await app.request("/?mode=terminal&q=" + input, { headers });
  assert.equal(page.status, 400);
  const out = await page.text();
  assert.ok(!out.includes(input));
  assert.match(out, /role="alert">Unknown command/);
  assert.match(out, /<form [^>]*data-command=""/);
});

test("mobile tabs and switcher use catalog destinations and the mode link retains inspector context", async () => {
  for (const mode of ["workspace", "terminal"]) {
    const out = await (await app.request("/?q=packs+tasks+show+FJ-81&from=today&mode=" + mode, { headers })).text();
    const tabs = out.match(/<nav class="cx-tabs"[^>]*>([\s\S]*?)<\/nav>/)![1];
    const hrefs = (s: string) => [...s.matchAll(/href="(\/\?[^"]+)"/g)].map(m => new URL(m[1].replaceAll("&amp;", "&"), "http://localhost"));
    const links = hrefs(tabs);
    assert.deepEqual(links.map(x => x.searchParams.get("q")), ["now", "today", "packs", "packs tasks show FJ-81"]);
    assert.ok(links.slice(0, 3).every(x => x.searchParams.get("mode") === "workspace"));
    assert.equal(links[3].searchParams.get("mode"), mode === "terminal" ? "workspace" : "terminal");
    assert.equal(links[3].searchParams.get("from"), "today");
    assert.match(tabs, /id="cx-switch" aria-haspopup="dialog" aria-controls="cx-jump"/);
    const switcher = out.match(/<div class="cx-pack-links" hidden>([\s\S]*?)<\/div>/)![1];
    assert.deepEqual(hrefs(switcher).map(x => x.searchParams.get("q")), ["packs agents", "packs prs", "packs deploys", "packs tasks"]);
    assert.equal(out.includes('id="cx-sheet"'), mode === "workspace");
    if (mode === "workspace") {
      assert.match(out, /class="cx-open-term" href="\/\?q=packs\+tasks\+show\+FJ-81&amp;mode=terminal&amp;from=today"/);
      assert.equal(out.match(/id="cx-title"/g)?.length, 1);
    }
  }
});

test("checkout discovers commands and shortcuts without leaking into demo or other snapshots", async () => {
  const now = new Date(2026, 2, 9, 0, 1);
  const hash = "a".repeat(40);
  const log = [hash, +now / 1000, "First\x1b[2J", "b".repeat(40), +now / 1000 - 120, "Earlier", ""].join("\0");
  const views = checkout(log, now);
  const local = createCanary((commands, q) => commands.find(x => x === q), "demo-token", views);
  const command = "packs commits show aaaaaaaaaaaa";
  assert.equal(views.get("now")!.sections[0].rows[0].command, command);
  assert.deepEqual(views.get("today")!.sections[0].rows.map(r => r.command), [command]);
  assert.equal(views.get(command)!.title, "First[2J");
  assert.equal(views.get("packs commits")!.sections.length, 2);
  assert.equal(views.get("packs info commits")!.sections[0].rows.length, 2);
  assert.ok(!checkout("", now).has(command));
  assert.throws(() => checkout("broken"));
  const url = "/api/view?q=packs+commits";
  assert.equal((await app.request(url, { headers })).status, 400);
  assert.equal((await local.request(url)).status, 404);
  assert.deepEqual(await (await local.request(url, { headers })).json(), views.get("packs commits"));
  for (const mode of ["workspace", "terminal"]) {
    const page = await (await local.request("/?q=packs+commits&mode=" + mode, { headers })).text();
    assert.match(page, /data-command="packs commits"\s+data-jump="c"/);
    assert.doesNotMatch(page, /Northwind|packs tasks/);
    assert.match(page, mode === "workspace" ? /class="cx-timeline"/ : /data-number="2"/);
  }
});

test("pack registration refuses duplicate destinations, ambiguous shortcuts and oversized catalogs", () => {
  const entry = { id: "1", title: "Change", note: "", group: "Recent", detail: "" };
  const pack: CanaryPack = { id: "changes", name: "Changes", about: "", icon: "branch", entries: [entry] };
  const build = (...packs: CanaryPack[]) => workspace("Test", packs, () =>
    ["now", "today"].map(command => ({ command, title: command, layout: "overview", sections: [], summary: "" })));
  assert.throws(() => build(pack, pack), /command/);
  assert.throws(() => build({ ...pack, shortcut: "x" }), /shortcut/);
  assert.throws(() => build({ ...pack, id: "nested pack" }), /pack id/);
  assert.throws(() => build({ ...pack, entries: [{ ...entry, id: "a\nb" }] }), /record id/);
  const many = build({ ...pack, entries: Array.from({ length: 500 }, (_, i) => ({ ...entry, id: String(i) })) });
  assert.deepEqual(many.routes, build(pack).routes);
  assert.equal(viewFor(many, "packs changes show 499")?.title, entry.title);
  assert.throws(() => build(...Array.from({ length: 150 }, (_, i) => ({ ...pack, id: "pack" + i }))), /too large/);
});

test("limited pack lists keep group order and inspector context without mutating the workspace", async () => {
  const q = "packs tasks list --limit 3";
  const json = async (q: string) => app.request("/api/view?" + new URLSearchParams({ q }), { headers });
  const result = await (await json(q)).json();
  assert.equal(result.command, q);
  assert.equal(result.summary, "Showing 3 of 4");
  assert.deepEqual(result.sections.map((s: { rows: unknown[] }) => s.rows.length), [2, 1]);
  const full = await (await json("packs tasks")).json();
  assert.equal(full.sections.length, 3);
  assert.deepEqual((await (await json("packs tasks list")).json()).sections, full.sections);
  for (const bad of ["packs tasks show missing", "packs tasks list --limit 0", "packs unknown list", "packs tasks list --limit 101"]) {
    assert.equal((await json(bad)).status, 400);
  }
  for (const mode of ["workspace", "terminal"]) {
    const page = async (id: string) => (await app.request("/?" + new URLSearchParams({
      q: "packs tasks show " + id, from: q, mode,
    }), { headers })).text();
    const last = await page("FJ-80");
    assert.match(last, /data-return href="[^"]*packs\+tasks\+list\+--limit\+3/);
    assert.match(last, /3 \/ 3/);
    assert.doesNotMatch(last, /data-step="1"/);
    assert.match(await page("FJ-79"), /4 \/ 4/);
  }
});
