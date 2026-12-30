/** Dovre 2.0 on one's own machine: an instance's packs, checkouts and code host, and sign-ins that come back. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { UnreadPane } from "../src/bridge/rex-activity.ts";
import type { InteractiveTask } from "../src/bridge/rex.ts";
import { gitLog } from "../src/canary/checkout-git.ts";
import { definePack, type PackContext, source } from "../src/canary/contract.ts";
import { createLocalWorkspace, type LocalOptions } from "../src/canary/local.ts";
import type { CommandEngine } from "../src/canary/resolve.ts";
import { validateFields } from "../src/canary/blocks.ts";
import type { Session } from "../src/sources/claude.ts";

const ORIGIN = "http://127.0.0.1:4999";
const engine = ((_routes: string[], q: string) => q) as unknown as CommandEngine;

/** Takes any sign-in with the state `mine`, once. */
const gate = (seen: Record<string, string>[] = []) => {
  let who = "nobody";
  return definePack({
    id: "gate", name: "Gate", icon: "shield", about: "Signs in elsewhere.",
    settings: [{ key: "GATE_NAME", label: "Name" }],
    sources: {
      me: source({ load: async (ctx) => [who, await (async () => ctx.forge.me())().catch((e: Error) => e.message), ctx.callbackUrl, ctx.settings.GATE_NAME].join(" ") }),
      repos: source({ load: async (ctx) => (await ctx.checkouts.list()).map((c) => c.repo).join(",") }),
    },
    signIn: {
      finish: async (_ctx: PackContext, params) => {
        seen.push(params);
        if (params.state === "boom") throw new Error("a secret reason");
        if (params.state !== "mine" || who !== "nobody") return { ok: false, message: "Not one of mine <b>" };
        who = "somebody";
        return { ok: true, message: "Welcome." };
      },
    },
    show: ({ sources, ui }) => ({ summary: `${sources.me.data} ${sources.repos.data}`, page: { blocks: [ui.facts("Out", [{ label: "There", value: "Go", url: "https://example.com/a?b=c" }, { label: "Bad", value: "Stay", url: "javascript:alert(1)" }])] } }),
  });
};

async function start(t: TestContext, more: Partial<LocalOptions> = {}) {
  const codeDir = mkdtempSync(join(tmpdir(), "dovre-local-"));
  t.after(() => rmSync(codeDir, { recursive: true, force: true }));
  for (const [dir, url] of [["shop", "https://acme.ghe.com/ACME/shop.git"], ["other", "https://github.com/ACME/other.git"], ["foreign", "https://acme.ghe.com/else/foreign.git"]]) {
    mkdirSync(join(codeDir, dir!, ".git"), { recursive: true });
    writeFileSync(join(codeDir, dir!, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
  }
  const lines: string[] = [];
  const local = await createLocalWorkspace({ packs: [gate()], owners: "ACME", forgeHost: "acme.ghe.com", codeDir, token: "secret", port: 4999, engine, log: (l) => lines.push(l), ...more });
  const get = (path: string, signedIn = true) => local.fetch(new Request(ORIGIN + path, { headers: signedIn ? { cookie: "dovre_canary=secret" } : {} }));
  const act = (form: Record<string, string>) => local.fetch(new Request(`${ORIGIN}/act`, { method: "POST", headers: { cookie: "dovre_canary=secret", origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) }));
  return { ...local, get, act, lines, codeDir };
}

test("it starts with the instance's own packs and checkouts, and nothing made up", async (t) => {
  const d = await start(t, { env: { GATE_NAME: "north" } });
  const views = d.host.current();
  assert.match(views.get("packs gate")!.summary, /nobody This Dovre has no code host set up\. http:\/\/127\.0\.0\.1:4999\/callback\/gate north acme\/shop$/);
  assert.equal(views.get("packs tasks")!.sections.flatMap((s) => s.rows).filter((r) => r.command?.includes(" show ")).length, 0);
  assert.ok(!views.has("packs deploys") && !views.has("packs agents"), "what isn't set up isn't shown");
  assert.equal((await d.get("/?q=now")).status, 200);
  assert.equal((await d.get("/?q=now", false)).status, 404);
  assert.equal((await d.fetch(new Request("http://evil.example/?q=now", { headers: { cookie: "dovre_canary=secret" } }))).status, 404);
});

test("without a repo to follow it starts with what it has, and says what's missing", async (t) => {
  const seen = async (more: Partial<LocalOptions>) => {
    const d = await start(t, { fetchFn: async () => Response.json({ login: "me" }), ...more });
    const page = async (q: string) => {
      const res = await d.get(`/?q=${encodeURIComponent(q)}`);
      assert.equal(res.status, 200, q);
      return res.text();
    };
    return { d, page };
  };
  const { d, page } = await seen({ owners: "", codeDir: join(tmpdir(), "dovre-not-there"), forgeHost: undefined, rex: { agents: ["claude"] } });
  const views = d.host.current();
  for (const id of ["setup", "tasks", "gate"]) assert.ok(views.has(`packs ${id}`), id);
  for (const id of ["commits", "agents", "deploys", "issues", "prs"]) assert.ok(!views.has(`packs ${id}`), id);
  for (const q of ["today", "packs", "packs tasks", "status", "help"]) await page(q);
  assert.match(await page("now"), /no repos to follow/);
  assert.match(await page("packs setup"), /whose repos to follow/);
  assert.match(await page("packs setup"), /not there/);
  assert.equal((await d.get("/?q=packs+setup", false)).status, 404);

  assert.match(await (await seen({ owners: "nobody", codeDir: join(tmpdir(), "dovre-not-there") })).page("packs setup"), /Point to the folder/);
  const hostile = await seen({ owners: "<script>alert(1)</script>", forgeToken: "secret-token-42" });
  const text = await hostile.page("packs setup") + await hostile.page("now");
  assert.match(text, /Clone a repo of/);
  assert.ok(!text.includes("<script>alert"));
  assert.ok(!(text + hostile.d.lines.join()).includes("secret-token-42"));
  assert.ok(!(await seen({})).d.host.current().has("packs setup"), "gone once there's a repo");
});

test("the code host's token goes to that host only, and says who I am", async (t) => {
  const asked: string[] = [];
  const d = await start(t, {
    forgeToken: "tok",
    fetchFn: async (url, init) => {
      const u = new URL(String(url));
      asked.push(u.host);
      assert.match(new Headers(init?.headers).get("authorization") ?? "", /tok/);
      return Response.json(u.pathname.endsWith("/user") ? { login: "ola", name: null } : u.pathname.includes("/actions/") ? { workflow_runs: [] } : []);
    },
  });
  assert.match(d.host.current().get("packs gate")!.summary, /^nobody ola /);
  assert.ok(asked.length > 0 && asked.every((h) => h === "acme.ghe.com" || h.endsWith(".acme.ghe.com")), asked.join());
  assert.ok(d.host.current().has("packs deploys"));
});

test("with many checkouts it follows the ones used last", async (t) => {
  const { codeDir } = await start(t);
  for (let i = 10; i < 24; i++) {
    const git = join(codeDir, `r${i}`, ".git");
    mkdirSync(git, { recursive: true });
    writeFileSync(join(git, "config"), `[remote "origin"]\n\turl = git@acme.ghe.com:ACME/r${i}.git\n`);
    writeFileSync(join(git, "index"), "");
    utimesSync(join(git, "index"), i, i);
  }
  const lines: string[] = [];
  const d = await createLocalWorkspace({ packs: [], owners: "ACME", forgeHost: "acme.ghe.com", codeDir, token: "x", port: 1, engine, log: (l) => lines.push(l) });
  const { repos } = d.host.scope();
  assert.deepEqual([repos.length, repos[0], repos.at(-1)], [12, "acme/r23", "acme/r12"]);
  assert.match(lines.join(), /12 of 15 repos/);
});

test("a private task stays on the list of whoever is at the machine", async (t) => {
  const d = await start(t);
  const res = await d.act({ command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", field_title: "Mine alone", field_kind: "task", field_priority: "normal", field_private: "on" });
  assert.match(res.headers.get("location")!, /act=ok/);
  assert.match(await (await d.get("/?q=packs+tasks")).text(), /Mine alone/);
});

test("a sign-in comes back without the cookie, to the pack that waits for it, and shows nothing else", async (t) => {
  const seen: Record<string, string>[] = [];
  const d = await start(t, { packs: [gate(seen)] });
  const back = async (path: string, init?: RequestInit) => {
    const res = await d.fetch(new Request(ORIGIN + path, init));
    return { status: res.status, text: await res.text() };
  };
  const wrong = await back("/callback/gate?state=guess&code=1");
  assert.equal(wrong.status, 400);
  assert.match(wrong.text, /Not one of mine &lt;b&gt;/);
  assert.doesNotMatch(wrong.text, /http-equiv="refresh"/, "it stays to be read");
  const right = await back("/callback/gate?state=mine&code=1");
  assert.equal(right.status, 200);
  assert.match(right.text, /<meta http-equiv="refresh" content="0;url=\/\?q=packs\+gate&amp;act=ok&amp;msg=Welcome\.">/, "on to the pack's page");
  assert.match(d.host.current().get("packs gate")!.summary, /^somebody/, "the page is fresh");
  assert.deepEqual(seen.at(-1), { state: "mine", code: "1" });

  const boom = await back("/callback/gate?state=boom");
  assert.equal(boom.status, 400);
  assert.ok(!boom.text.includes("a secret reason") && d.lines.some((l) => l.includes("a secret reason")));
  for (const path of ["/callback/tasks?state=mine", "/callback/nope", "/callback/gate/more", "/callback"]) assert.equal((await back(path)).status, 404, path);
  assert.equal((await back("/callback/gate?state=mine", { method: "POST" })).status, 404);
  assert.equal((await d.fetch(new Request("http://evil.example/callback/gate?state=mine"))).status, 404);
  assert.equal(seen.length, 3);
});

test("an action sends the browser to the other site's sign-in, over https and only from a pack that has one", async (t) => {
  let to = "https://login.example.com/authorize?state=mine&next=%22%3E%3Cb%3E";
  const leaver = (signIn: boolean) => definePack({
    id: "leaver", name: "Leaver", icon: "shield", about: "Signs in elsewhere.",
    ...(signIn ? { signIn: { finish: async () => ({ ok: true, message: "" }) } } : {}),
    actions: { connect: { about: "Start a sign-in", run: async () => ({ ok: true, message: "Off <b>you</b> go.", goTo: to }) } },
    show: ({ ui }) => ({ summary: "", page: { blocks: [], actions: [ui.act("connect", { label: "Connect" })] } }),
  });
  const press = async (signIn = true) => {
    const d = await start(t, { packs: [leaver(signIn)] });
    const a = d.host.current().get("packs leaver")!.actions![0]!;
    const res = await d.act({ command: "packs leaver", actionId: a.id, op: a.op, version: a.version });
    return { res, text: await res.text(), lines: d.lines.join() };
  };
  const { res, text } = await press();
  assert.equal(res.status, 200, "a redirect from a form to another site is stopped by form-action");
  assert.match(res.headers.get("content-security-policy")!, /form-action 'self'/);
  assert.match(text, /<meta http-equiv="refresh" content="0;url=https:\/\/login\.example\.com\/authorize\?state=mine&amp;next=%22%3E%3Cb%3E">/);
  assert.match(text, /<a data-leave href="https:\/\/login\.example\.com\/[^"]*">Go to login\.example\.com<\/a>/);
  assert.match(text, /Off &lt;b&gt;you&lt;\/b&gt; go\./);

  const refused = async (signIn?: boolean) => {
    const { res, text, lines } = await press(signIn);
    assert.equal(res.status, 303);
    assert.match(res.headers.get("location")!, /^\/\?.*act=err/);
    assert.ok(!text.includes("data-leave"));
    return lines;
  };
  assert.match(await refused(false), /only a pack with a sign-in/);
  for (to of ["http://login.example.com/", "javascript:alert(1)", "//login.example.com", "https://a:b@login.example.com", ""]) assert.match(await refused(), /Invalid address/, to);
});

test("a file dropped on a pack's page goes to that pack: from Dovre's own page only, whole, and no bigger than it says", async (t) => {
  const got: [string, string][] = [];
  const box = (files: object | undefined) => definePack({
    id: "box", name: "Box", icon: "db", about: "Takes files.",
    ...(files ? { files: files as never } : {}),
    sources: { n: source({ load: async () => got.length }) },
    show: ({ sources, ui }) => ({ summary: `${sources.n.data} in`, page: { blocks: [ui.facts("Box", [{ label: "In", value: sources.n.data ?? 0 }])] } }),
  });
  const takes = {
    label: "Drop a <b>CSV</b>", accept: [".csv"], maxBytes: 10,
    take: async (_ctx: PackContext, f: { name: string; body: ReadableStream<Uint8Array> }) => {
      if (f.name === "boom.csv") throw new Error("a secret reason");
      got.push([f.name, await new Response(f.body).text()]);
      return { ok: true, message: "In the box." };
    },
  };
  const d = await start(t, { packs: [box(takes)] });
  const send = (name: string, body: BodyInit | null, o: { path?: string; headers?: Record<string, string> } = {}) =>
    d.fetch(new Request(`${ORIGIN}${o.path ?? "/files/box"}?name=${encodeURIComponent(name)}`, { method: "POST", headers: { cookie: "dovre_canary=secret", origin: ORIGIN, ...o.headers }, body, duplex: "half" } as RequestInit));
  const page = await (await d.get("/?q=packs+box")).text();
  assert.match(page, /<div class="cx-drop" data-drop="box" data-max="10"/);
  assert.match(page, /accept="\.csv">Drop a &lt;b&gt;CSV&lt;\/b&gt;, or/);
  assert.doesNotMatch(await (await d.get("/?q=packs+tasks")).text(), /cx-drop"/);

  assert.deepEqual(await (await send("C:\\fake\\A.CSV", "a,b")).json(), { ok: true, message: "In the box.", to: "/?q=packs+box&act=ok&msg=In+the+box." });
  assert.deepEqual(got, [["A.CSV", "a,b"]]);
  assert.match(d.host.current().get("packs box")!.summary, /^1 in/, "the page is fresh");

  assert.equal((await send("a.csv", "x", { headers: { cookie: "" } })).status, 404);
  assert.equal((await send("a.csv", "x", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await send("a.csv", "x", { headers: { "sec-fetch-site": "cross-site" } })).status, 404);
  for (const path of ["/files/tasks", "/files/nope", "/files"]) assert.equal((await send("a.csv", "x", { path })).status, 404, path);

  const refused = async (name: string, body: BodyInit) => {
    const r = await (await send(name, body)).json() as { ok: boolean; message: string };
    assert.equal(r.ok, false);
    return r.message;
  };
  assert.match(await refused("a.txt", "x"), /It takes \.csv/);
  assert.match(await refused("a\n.csv", "x"), /can't be used/);
  assert.match(await refused("a.csv", "12345678901"), /too big/);
  const unsaid = new ReadableStream({ start(c) { for (let i = 0; i < 4; i++) c.enqueue(new TextEncoder().encode("12345")); c.close(); } });
  assert.match(await refused("a.csv", unsaid), /too big/, "also when it doesn't say how big it is");
  const boom = await refused("boom.csv", "x");
  assert.ok(!boom.includes("secret") && d.lines.some((l) => l.includes("a secret reason")));
  assert.equal(got.length, 1);
  const log = JSON.stringify((await d.db.prepare("SELECT * FROM actions").all()).results);
  assert.match(log, /box\.files/);
  assert.doesNotMatch(log, /\.csv/i, "what a file is called isn't kept");

  assert.ok(!(await (await (await start(t, { packs: [box(undefined)] })).get("/?q=packs+box")).text()).includes('class="cx-drop"'));
  const wrong = await start(t, { packs: [box({ ...takes, accept: ["csv"] })] });
  assert.match(wrong.lines.join(), /which endings/);
  for (const maxBytes of [NaN, 0, "10"]) assert.match((await start(t, { packs: [box({ ...takes, maxBytes })] })).lines.join(), /isn't a size/, "a limit that isn't one would let anything in");
});

test("a field leads out over https, in a tab of its own, or nowhere", async (t) => {
  const page = await (await (await start(t)).get("/?q=packs+gate")).text();
  assert.match(page, /<a class="" href="https:\/\/example\.com\/a\?b=c" target="_blank" rel="noopener noreferrer">Go ↗<\/a>/);
  assert.match(page, /<dd>Stay<\/dd>/);
  for (const url of ["http://example.com", "javascript:alert(1)", "https://a:b@example.com", "//example.com", "", 1]) {
    assert.throws(() => validateFields([{ label: "a", value: "b", url }]), /Invalid address/, String(url));
  }
  assert.throws(() => validateFields([{ label: "a", value: "b", url: "https://example.com", command: "now" }]), /one place/);
});

const WORK = "session:00000000-0000-0000-0000-0000000000a1";
const PLAY = "session:00000000-0000-0000-0000-0000000000a2";
const choose = async (d: Awaited<ReturnType<typeof start>>, session: string) =>
  (await d.act({ command: "packs agents", actionId: "rex-session", op: "agents.session", version: "session", field_session: session })).headers.get("location")!;

/** A Rex: what it's asked to open is kept, and shows up as a pane when `open`. */
function fakeRex() {
  const opened: { repo: string; cwd: string; task: InteractiveTask }[] = [];
  const panes: Session[] = [];
  const rex = {
    opened, panes, down: false, open: true, unreadable: false,
    there: [{ id: WORK, label: "work" }, { id: PLAY, label: "<b>play</b>" }],
    /** What the panes in the other sessions are called. */
    others: [] as string[],
    /** The session those in `panes` are in. */
    here: WORK,
    slow: 0,
    choices: async () => {
      if (rex.slow) await new Promise((r) => setTimeout(r, rex.slow));
      if (rex.down) throw new Error("Rex did not answer.");
      return [...rex.there];
    },
    allPanes: async () => {
      if (rex.down) throw new Error("Rex did not answer.");
      const named = (id: string) => (label: string) => ({ label, session: rex.there.find((s) => s.id === id)! });
      return [...panes.map((p) => p.rexLabel!).map(named(rex.here)), ...rex.others.map(named(rex.here === WORK ? PLAY : WORK))];
    },
    sessions: async (unread?: (p: UnreadPane) => void) => {
      if (rex.down) throw new Error("Rex did not answer.");
      if (!rex.unreadable) return [...panes];
      for (const p of panes) unread?.({ pane: p.rexPane!, label: p.rexLabel });
      return [];
    },
    interactive: async (repo: string, cwd: string, task: InteractiveTask) => {
      if (rex.down) throw new Error("Rex did not answer.");
      opened.push({ repo, cwd, task });
      if (task.kind === "resume") return "resumed" as const;
      if (!rex.open) return "opened" as const;
      const target = task.kind === "session" ? "session" : `${task.kind}-${task.kind === "task" ? task.id : task.number}`;
      const label = `Dovre ${repo.split("/")[1]} · ${target} · ${task.agent} [0123456789ab]`;
      if (panes.some((p) => p.rexLabel === label)) return "resumed" as const;
      panes.push(pane(panes.length + 1, repo, label));
      return "opened" as const;
    },
  };
  return rex;
}
const pane = (n: number, repo: string, rexLabel: string): Session => {
  const id = `00000000-0000-0000-0000-00000000000${n}`;
  return { sessionId: id, rexPane: `block:${id}`, rexLabel, kind: "rex", live: true, harness: "claude", repo, status: "busy", title: rexLabel, prs: [], subagentsRunning: 0 };
};

test("agents: starts one in the repo in front, and goes back to a pane", async (t) => {
  const bridge = fakeRex();
  bridge.panes.push(pane(9, "acme/shop", "<b>mine</b>"));
  const d = await start(t, { rex: { agents: ["claude"], bridge } });
  assert.match(await choose(d, WORK), /act=ok/);
  const page = await (await d.get("/?q=packs+agents")).text();
  assert.match(page, /mine/, "a pane can be called anything");
  assert.doesNotMatch(page, /<b>mine|value="codex"/);

  const ok = async (form: Record<string, string>) => /act=ok/.test((await d.act(form)).headers.get("location") ?? "");
  const begin = { command: "packs agents", actionId: "start-session", op: "agents.start", version: "agents" };
  assert.ok(await ok({ ...begin, field_harness: "claude" }));
  assert.deepEqual(bridge.opened.map((o) => [o.repo, o.cwd, o.task]), [["acme/shop", realpathSync.native(join(d.codeDir, "shop")), { kind: "session", agent: "claude" }]]);
  assert.ok(!(await ok({ ...begin, field_harness: "codex" })), "not installed");

  const id = bridge.panes[0]!.sessionId;
  assert.ok(await ok({ command: `packs agents show ${id}`, actionId: "resume", op: "agents.resume", version: `block:${id}` }));
  assert.deepEqual(bridge.opened.at(-1)!.task, { kind: "resume", pane: `block:${id}` });
  assert.ok(!(await ok({ command: `packs agents show ${id}`, actionId: "resume", op: "agents.resume", version: "block:other" })));
  assert.equal(bridge.opened.length, 2);

  bridge.down = true;
  assert.ok(!(await ok({ ...begin, field_harness: "claude" })));
  assert.match(d.host.statuses().agents!.state, /stale|error/, "a Rex that doesn't answer isn't an empty one");
});

test("agents: a task goes over with its own words, once, until its pane is gone", async (t) => {
  let at = Date.parse("2026-12-28T10:00:00Z");
  const bridge = fakeRex();
  const d = await start(t, { rex: { agents: ["claude"], bridge }, now: () => at });
  await choose(d, WORK);
  const make = (repo: string) => d.act({ command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", field_title: "Mend the till", field_kind: "task", field_priority: "normal", field_notes: "It sticks", field_repo: repo });
  assert.match((await make("acme/foreign")).headers.get("location")!, /act=(?!ok)/);
  assert.match((await make("acme/shop")).headers.get("location")!, /act=ok/);
  const view = () => d.host.current().get("packs tasks show T-1")!;
  const go = async () => {
    const a = view().actions?.find((x) => x.op === "tasks.start_agent");
    return a ? (await d.act({ command: "packs tasks show T-1", actionId: a.id, op: a.op, version: a.version, field_harness: "claude" })).headers.get("location")! : "not offered";
  };

  bridge.down = true;
  assert.match(await go(), /act=(?!ok)/, "nothing is said to run when Rex doesn't answer");
  bridge.down = false;
  assert.match(await go(), /act=ok/);
  const { task } = bridge.opened[0]!;
  assert.ok(task.kind === "task" && task.id === "T-1");
  assert.match(task.prompt, /Mend the till\n\nIt sticks/);
  assert.match(task.prompt, /tasks_claim with id "T-1"/);
  assert.doesNotMatch(task.prompt, /issues\//, "no issue of the same number");
  assert.equal(await go(), "not offered");
  assert.match(await (await d.get(`/?q=packs+agents+show+${bridge.panes[0]!.sessionId}`)).text(), /<a[^>]*href="[^"]*packs(?:\+|%20)tasks(?:\+|%20)show(?:\+|%20)T-1[^"]*"[^>]*><code>T-1</, "it leads back to the task");

  const settle = async () => { await d.host.refresh("agents"); await d.host.refresh("tasks"); };
  bridge.unreadable = true;
  at += 120_000;
  await settle();
  assert.equal(await go(), "not offered", "a pane that can't be read may still have its agent in it");
  const agents = await (await d.get("/?q=packs+agents")).text();
  assert.match(agents, /Unknown/);
  assert.match(agents, /T-1/, "and it's still listed");
  const one = await (await d.get(`/?q=packs+agents+show+${bridge.panes[0]!.sessionId}`)).text();
  assert.match(one, /Rex didn(?:'|&#39;|&#x27;)t say what this session is doing/);
  assert.doesNotMatch(one, />Idle</);
  bridge.unreadable = false;
  at -= 120_000;

  bridge.panes.length = 0;
  await settle();
  assert.equal(await go(), "not offered", "a pane gets a moment to show up");
  at += 120_000;
  await settle();
  assert.match(await go(), /act=ok/, "let go, it can be started again");
});

test("agents: without Rex there are none, and without an agent none can be started", async (t) => {
  const d = await start(t, { rex: { agents: [], bridge: fakeRex() } });
  await choose(d, WORK);
  assert.match(d.lines.join(), /No agents on the PATH/);
  assert.ok(d.host.current().has("packs agents") && !d.host.current().get("packs agents")!.actions?.some((a) => a.op === "agents.start"));
  assert.ok(!(await start(t)).host.current().has("packs agents"));
});

test("agents: the Rex session is chosen on the page, works at once and is still there after a restart", async (t) => {
  const bridge = fakeRex();
  const dir = mkdtempSync(join(tmpdir(), "dovre-local-db-"));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows, while the database is open */ } });
  const opts = { rex: { agents: ["claude" as const], bridge }, dbPath: join(dir, "d.sqlite") };
  const d = await start(t, opts);
  const page = async (on = d) => (await on.get("/?q=packs+agents")).text();
  const begin = { command: "packs agents", actionId: "start-session", op: "agents.start", version: "agents", field_harness: "claude" };

  const first = await page();
  assert.match(first, /Not chosen yet/);
  assert.match(first, /Choose Rex session/);
  assert.doesNotMatch(first, /<b>play|Start session/);
  assert.doesNotMatch((await d.act(begin)).headers.get("location")!, /act=ok/);
  await d.act({ command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", field_title: "Mend", field_kind: "task", field_priority: "normal", field_repo: "acme/shop" });
  const a = d.host.current().get("packs tasks show T-1")!.actions!.find((x) => x.op === "tasks.start_agent")!;
  const task = await d.act({ command: "packs tasks show T-1", actionId: a.id, op: a.op, version: a.version, field_harness: "claude" });
  assert.match(decodeURIComponent(task.headers.get("location")!).replaceAll("+", " "), /Choose a Rex session on the Agents page first/);
  assert.equal(bridge.opened.length, 0);

  const LATE = "session:00000000-0000-0000-0000-0000000000a3";
  bridge.there.push({ id: LATE, label: "late" });
  assert.match(await page(), /late/, "one opened in Rex just now can be chosen");
  assert.match(await choose(d, LATE), /act=ok/);
  assert.match(await page(), /Change Rex session/);
  assert.match((await d.act(begin)).headers.get("location")!, /act=ok/, "without starting Dovre again");
  assert.doesNotMatch(await choose(d, "session:nope"), /act=ok/);

  bridge.there[2]!.label = "renamed";
  const again = await start(t, opts);
  assert.match(await page(again), /<dd[^>]*>renamed</);
  bridge.there.pop();
  assert.match(await page(again), /late \(not found in Rex\)/);
  assert.match(await choose(again, PLAY), /act=ok/);
  bridge.down = true;
  assert.match(await page(again), /‹b›play‹\/b›/, "as last known when Rex doesn't answer");
});

test("agents: changing the Rex session doesn't let go of a task whose agent is in the one before", async (t) => {
  let at = Date.parse("2026-12-30T10:00:00Z");
  const bridge = fakeRex();
  const d = await start(t, { rex: { agents: ["claude"], bridge }, now: () => at });
  await choose(d, WORK);
  await d.act({ command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", field_title: "Mend", field_kind: "task", field_priority: "normal", field_repo: "acme/shop" });
  const offered = () => d.host.current().get("packs tasks show T-1")!.actions?.find((x) => x.op === "tasks.start_agent");
  const a = offered()!;
  await d.act({ command: "packs tasks show T-1", actionId: a.id, op: a.op, version: a.version, field_harness: "claude" });
  assert.equal(bridge.opened.length, 1);

  bridge.others.push(bridge.panes.pop()!.rexLabel!);
  await choose(d, PLAY);
  bridge.here = PLAY;
  at += 120_000;
  const settle = async () => { await d.host.refresh("agents"); await d.host.refresh("tasks"); };
  await settle();
  assert.ok(!offered(), "its agent is still at it");
  const { allPanes } = bridge;
  bridge.others.length = 0;
  bridge.allPanes = async () => { throw new Error("Rex did not answer."); };
  await settle();
  assert.ok(!offered(), "not knowing isn't being gone");
  bridge.allPanes = allPanes;
  await settle();
  assert.ok(offered(), "let go once its pane is gone everywhere");
});

test("agents: handed back in one Rex session, a task isn't given to a second agent in another", async (t) => {
  let at = Date.parse("2026-12-30T10:00:00Z");
  const bridge = fakeRex();
  const d = await start(t, { rex: { agents: ["claude", "codex"], bridge }, now: () => at });
  await choose(d, WORK);
  await d.act({ command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", field_title: "Mend", field_kind: "task", field_priority: "normal", field_repo: "acme/shop" });
  const settle = async () => { await d.host.refresh("agents"); await d.host.refresh("tasks"); };
  const go = async (harness = "claude") => {
    const a = d.host.current().get("packs tasks show T-1")!.actions?.find((x) => x.op === "tasks.start_agent");
    return a ? decodeURIComponent((await d.act({ command: "packs tasks show T-1", actionId: a.id, op: a.op, version: a.version, field_harness: harness })).headers.get("location")!).replaceAll("+", " ") : "not offered";
  };
  assert.match(await go(), /act=ok/);
  const handBack = async () => { await d.db.prepare("UPDATE tasks_runs SET status = 'handed-off'").run(); await settle(); };
  await handBack();

  bridge.others.push(bridge.panes.pop()!.rexLabel!);
  await choose(d, PLAY);
  bridge.here = PLAY;
  for (const harness of ["claude", "codex"]) assert.match(await go(harness), /act=err.*claude still has T-1 open in the Rex session work\. Go on there, or close it first/);
  const { allPanes } = bridge;
  bridge.allPanes = async () => { throw new Error("Rex did not answer."); };
  assert.match(await go(), /act=err.*couldn't say whether an agent has this open/);
  bridge.allPanes = allPanes;
  assert.equal(bridge.opened.length, 1);

  bridge.others.length = 0;
  assert.match(await go("codex"), /act=ok/, "closed there, it can be started here");
  // Another agent's pane for the same task doesn't keep this run going.
  bridge.others.push("Dovre shop · task-T-1 · claude [0123456789ab]");
  bridge.panes.length = 0;
  at += 120_000;
  await settle();
  assert.equal((await d.db.prepare("SELECT status FROM tasks_runs").first<{ status: string }>())!.status, "done");
});

test("agents: with more Rex sessions than a list holds, one is written by its name", async (t) => {
  const bridge = fakeRex();
  for (let i = 0; i < 30; i++) bridge.there.push({ id: `session:${i}`, label: i > 27 ? "twin" : `n${i}` });
  const d = await start(t, { rex: { agents: ["claude"], bridge } });
  const page = async () => (await d.get("/?q=packs+agents")).text();
  assert.match(await page(), /Rex session[^]*<input[^>]*name="field_session"/);
  assert.doesNotMatch(await choose(d, "nope"), /act=ok/);
  assert.match(decodeURIComponent(await choose(d, "twin")).replaceAll("+", " "), /more than one session with that name/);
  assert.match(await choose(d, "n25"), /act=ok/);
  assert.match(await page(), /<dd[^>]*>n25</);
  assert.match(await choose(d, "session:29"), /act=ok/);
  bridge.there.length = 3;
  assert.match(await page(), /<select[^>]*name="field_session"/);
});

test("agents: the page doesn't wait for a slow Rex, and follows once it has answered", async (t) => {
  const bridge = fakeRex();
  const d = await start(t, { rex: { agents: ["claude"], bridge } });
  bridge.slow = 1500;
  bridge.there.push({ id: "session:late", label: "opened late" });
  const began = Date.now();
  const page = async () => (await d.get("/?q=packs+agents")).text();
  assert.doesNotMatch(await page(), /opened late/);
  assert.ok(Date.now() - began < 1300);
  bridge.slow = 0;
  await new Promise((r) => setTimeout(r, 1300));
  assert.match(JSON.stringify(d.host.current().get("packs agents")!.actions), /opened late/);
});

test("Git history that can't be read shows as failed, and a repo before its first commit as empty", async (t) => {
  const d = await start(t);
  const git = d.host.statuses().git!;
  assert.equal(git.state, "error");
  assert.match(git.error ?? "", /Could not read the checkout.s Git history/);
  assert.equal(d.host.current().get("packs commits")!.summary, "Commits couldn't be read · shop", "a failed read isn't an empty repo");
  const fresh = join(d.codeDir, "fresh");
  execFileSync("git", ["init", "-q", fresh]);
  assert.equal(await gitLog(fresh), "");
  await assert.rejects(gitLog(join(d.codeDir, "gone")), /Could not read/);
});

test("a write from another site is refused, and packs aren't given the raw MCP calls", async (t) => {
  const d = await start(t);
  const res = await d.fetch(new Request(`${ORIGIN}/act`, {
    method: "POST",
    headers: { cookie: "dovre_canary=secret", origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", field_title: "Not mine" }),
  }));
  assert.ok(res.status >= 400, String(res.status));
  assert.doesNotMatch(await (await d.get("/?q=packs+tasks")).text(), /Not mine/);
  // Which server a pack may call is its manifest's to say, and Dovre's to check: the calls behind that aren't for a pack to import.
  const { exports } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { exports: Record<string, string> };
  assert.deepEqual(Object.values(exports).filter((file) => /mcp|tools\.ts/.test(file)), []);
});
