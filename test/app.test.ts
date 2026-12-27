/** The app as a whole: who gets in, every page renders hostile data inert, the deploy actions do what they say. */
import { trackerPack } from "../src/packs/core/issues/test/withTracker.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { H, assertInert, deploy, move, note, pr, session, signedIn, snapshot } from "./helpers.ts";
import { investigateHref } from "../src/ui/kit.ts";
import { FORGE_CAN } from "../src/forge/types.ts";
import { historyPack } from "../src/packs/core/history/index.ts";
import type { Run } from "../src/agents/runner.ts";
import type { Pack } from "../src/packs/types.ts";

const PAGES = ["/", "/terminal", "/code", "/compare", "/todo", "/settings", `/settings?q=${encodeURIComponent(H)}`, "/settings/look", "/settings/layout", "/settings/notifications", "/settings/writes", "/settings/keys", "/settings/agents", "/settings/about", "/settings/calls", "/settings/sent", "/agents", "/agents/watch", "/agents/new", "/issues/new", "/issues/new?repo=ACME/FORMS", "/issues/new?kind=ticket&project=DEV", "/issues/new?kind=task", "/prs", "/worktrees", "/deploys", "/stacks", "/search", "/search?q=a", "/stats"];

test("nobody without the cookie, or on another host, learns anything is here", async () => {
  const { app, get } = signedIn(snapshot());
  assert.equal((await app.request("http://localhost/")).status, 404);
  assert.equal((await app.request("http://localhost/", { headers: { cookie: "u_tk=wrong" } })).status, 404);
  assert.equal((await app.request("http://evil.example/", { headers: { cookie: "u_tk=test-token" } })).status, 404);
  assert.equal((await app.request("http://localhost/login?tk=wrong")).status, 404);
  const login = await app.request("http://localhost/login?tk=test-token");
  assert.equal(login.status, 303);
  assert.match(login.headers.get("set-cookie") ?? "", /u_tk=test-token; .*HttpOnly/);
  assert.equal((await get("/")).status, 200);
  const to = async (next: string) => (await app.request(`http://localhost/login?tk=test-token&next=${encodeURIComponent(next)}`)).headers.get("location");
  assert.equal(await to("/deploys"), "/deploys");
  assert.equal(await to("//evil.example"), "/");
  assert.equal(await to("/\\evil.example"), "/");
  assert.equal(await to("https://evil.example"), "/");
});

test("the app's shell is public (manifest, icon, service worker, offline page, health); nothing else is", async () => {
  const { app } = signedIn(snapshot());
  for (const path of ["/healthz", "/manifest.webmanifest", "/sw.js", "/offline", "/assets/icon-192.png", "/assets/icon.svg"]) assert.equal((await app.request(`http://localhost${path}`)).status, 200, path);
  for (const path of ["/", "/settings", "/agents", "/events"]) assert.equal((await app.request(`http://localhost${path}`)).status, 404, path);
  const m = await (await app.request("http://localhost/manifest.webmanifest")).json();
  assert.equal(m.name, "Dovre");
  assert.equal(m.start_url, "/");
  assert.ok(m.icons.some((i: { sizes: string }) => i.sizes === "512x512"), "installable needs a large icon");
  const health = await (await app.request("http://localhost/healthz")).json();
  assert.deepEqual(Object.keys(health).sort(), ["ok", "pid", "startedAt", "version"], "health says nothing about my work");
  const login = await app.request("http://localhost/login?tk=test-token");
  assert.match(login.headers.get("set-cookie") ?? "", /Max-Age=34560000/, "the installed app stays signed in");
});

test("a form from another origin is refused", async () => {
  const { post, calls } = signedIn(snapshot());
  const res = await post("/deploys/approve", { repo: "ACME/a", run: "1" }, { origin: "http://evil.example" });
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test("every page renders, and hostile text from every source stays text", async () => {
  const bad = { title: H, line: H };
  const s = snapshot({
    login: H,
    prs: { ok: true, value: { mine: [pr({ title: H, repo: `ACME/${H}`, branch: H, url: `javascript:alert(1)` })], review: [pr({ title: H, author: H })] } },
    notes: { ok: true, value: [note({ title: H, repo: H })] },
    moves: { ok: true, value: [move({ actor: H, title: H, verb: H, repo: H, url: "javascript:x" }), move({ bot: true, actor: H, title: H })] },
    deploys: { ok: true, value: [deploy({ title: H, name: H, actor: H, branch: H, envs: [{ id: 1, name: H }], superseded: [deploy({ id: 2 })] })] },
  });
  void bad;
  const { get } = signedIn(s, {}, {
    sessions: { live: [session({ title: H, summary: H, lastPrompt: H, repo: H, branch: H, status: "idle", prs: [{ url: "javascript:x", repo: H, number: 1 }] })], recent: [session({ live: false, title: H })] },
    worktrees: [{ name: H, path: H, main: H, branch: H, head: "", changedAt: 0 }],
    // Stats draws the history pack's weeks: hostile titles and repos in its PR lists.
    packs: [
      trackerPack(),
      historyPack({
        history: () => ({
          view: () => ({
            gathering: false,
            history: { at: Date.now(), login: H, mine: [{ repo: `ACME/${H}`, number: 1, title: H, url: "javascript:x", createdAt: new Date().toISOString(), mergedAt: new Date().toISOString(), state: "MERGED", draft: false }], reviewsGiven: [], open: [{ repo: `ACME/${H}`, number: 2, title: H, url: "javascript:x", createdAt: "2026-01-01T00:00:00Z", draft: true, mine: false }], orgMerged: [], releases: [{ repo: H, at: new Date().toISOString(), tag: H }], commits: [], repos: 1 },
          }),
          refresh: async () => {},
        }),
      }),
    ],
  });
  for (const path of PAGES) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    const out = await res.text();
    assertInert(path, out);
    assert.ok(!out.includes('href="javascript:'), `${path}: a javascript: link got through`);
  }
});

test("Investigate (#214): the prompt from the link stays text, a bad repo or page is dropped, and the buttons hand it on", async () => {
  const { get } = signedIn(snapshot());
  const res = await get(`/investigate?${new URLSearchParams({ prompt: `Signal ${H} fired 33×`, repo: H, from: "javascript:alert(1)" })}`);
  assert.equal(res.status, 200);
  const out = await res.text();
  assertInert("/investigate", out);
  assert.ok(!out.includes('href="javascript:'));
  assert.doesNotMatch(out, /name="repo"/, "a repo that isn't owner/name is dropped");
  assert.match(out, /<form method="get" action="\/agents\/new[^"]*">/, "it hands the prompt to a new agent session");
  assert.match(out, /<input type="hidden" name="mode" value="plan">/);
  const ok = await (await get(`/investigate?${new URLSearchParams({ prompt: "look", repo: "ACME/shop-api", from: "/signals" })}`)).text();
  assert.match(ok, /name="repo" value="ACME\/shop-api"/);
  assert.match(ok, /From <a href="\/signals">/);
  assert.match(await (await get("/investigate")).text(), /the link carried no prompt/);
  assert.equal(investigateHref({ prompt: "a b", repo: "o/r", from: "/x" }), "/investigate?prompt=a+b&repo=o%2Fr&from=%2Fx");
});

test("Compare (#105): hostile text on both sides stays text, as lines and as JSON", async () => {
  const { post } = signedIn(snapshot());
  const lines = await post("/compare", { a: `one\n${H}\nthree`, b: `one\n${H}!\nthree` });
  assert.equal(lines.status, 200);
  const out = await lines.text();
  assertInert("/compare", out);
  assert.match(out, /class="diff"/);
  const json = await post("/compare", { a: JSON.stringify({ k: H, z: 1 }), b: JSON.stringify({ z: 2, k: H }), json: "1", split: "1" });
  const jo = await json.text();
  assertInert("/compare json", jo);
  assert.match(jo, /class="diff split"/);
  assert.equal((await post("/compare", { a: H, b: "{}", json: "1" })).status, 400, "Before isn't JSON");
});

test("the Packs page keeps a pack's manifest and settings inert", async () => {
  const { PACK_API } = await import("../src/packs/types.ts");
  const manifest = { api: PACK_API, id: "hostile", name: H, description: H, version: H, domain: "personal" as const, crons: [H], requiredBindings: [H], binaries: [H], settings: [{ key: H, label: H, help: H }, { key: "K", label: H, secret: true }, { key: "PICK", label: H, help: H, choices: [{ value: H, label: H }, { value: "ok", label: H }] }] };
  const off = { manifest: { ...manifest, id: "off-one", execution: "hosted-only" as const } };
  const released = { manifest: { ...manifest, id: "released", version: "1.2.0", api: "2.0" } };
  const { get } = signedIn(snapshot(), {}, { packs: [{ manifest, refresh: async () => {}, scheduled: async () => {} }, off, released], packEnv: { [H]: H, K: H } });
  const res = await get("/packs");
  assert.equal(res.status, 200);
  const out = await res.text();
  assertInert("/packs", out);
  assert.match(out, /1\.2\.0 · needs core API 2\.0/, "a released pack shows its version");
  const own = await (await get("/settings/packs/hostile")).text();
  assertInert("/settings/packs/hostile", own);
  assert.match(own, /<select name="PICK"><option value="" selected>Its default<\/option><option value="ok">/, "a choice's value outside the checks is left out (API 1.15)");
  assert.equal(out.match(/needs core API/g)?.length, 1, "a version that isn't x.y.z isn't shown");
});

test("the climb (#417) keeps a pack's name, description, why and setup inert, on the kit and at the summit", async () => {
  const { PACK_API } = await import("../src/packs/types.ts");
  const { panesOf } = await import("../src/config.ts");
  const manifest = { api: PACK_API, id: "hostile", name: H, description: H, domain: "personal" as const, roles: ["dev" as const], markers: ["Dockerfile"], settings: [{ key: "HOSTILE_KEY", label: H, required: true }], onboard: { steps: [{ id: "one", title: H }] } };
  const config = { panes: panesOf({}, { claude: true, omp: true, pwsh: true, db: true, terminals: true }), stored: {} as Record<string, string> };
  const { get, post } = signedIn(snapshot(), {}, { config, packs: [{ manifest, setup: { draw: () => ({ body: "" }) } }] });
  await post("/welcome/role", { role: "dev", forge: "github" });
  for (const at of ["welcome", "role", "machine", "q0", "q1", "packs", "summit", `${H}`]) {
    const res = await get(`/welcome?at=${encodeURIComponent(at)}`);
    assert.equal(res.status, 200, at);
    assertInert(`/welcome?at=${at}`, await res.text());
  }
});

test("Today tells a guest of the instance's snapshot whose work it is, and where to sign in (#544); a hostile login stays text", async () => {
  let guest: { connect?: string } | undefined;
  const { get } = signedIn(snapshot({ login: H }), {}, { guest: () => guest });
  assert.doesNotMatch(await (await get("/")).text(), /class="t2 sm guest"/, "nobody's guest: nothing said");
  guest = { connect: "/_auth/github" };
  const out = await (await get("/")).text();
  assertInert("Today for a guest", out);
  assert.match(out, /<p class="t2 sm guest">This is [^<]*'s work\. <a href="\/_auth\/github">Sign in with GitHub<\/a> to see your own\.<\/p>/);
});

test("No code host (#421): Settings → Work, the Packs page and Today keep a hostile forge name inert", async () => {
  const { get, post } = signedIn(snapshot({ name: H }), {}, { forge: { id: "github", name: H, can: [...FORGE_CAN] } });
  assert.equal((await post("/settings/work/code-host", { host: "none" })).status, 303);
  for (const path of ["/settings/work", "/packs", "/", "/settings?q=code"]) assertInert(path, await (await get(path)).text());
});

test("setup pages (#418) keep a pack's name, step title, body, wait and error inert", async () => {
  const { PACK_API } = await import("../src/packs/types.ts");
  const { html } = await import("hono/html");
  const hostile: Pack = {
    manifest: { api: PACK_API, id: "hostile", name: H, description: H, domain: "work", onboard: { steps: [{ id: "one", title: H }, { id: "two", title: H }] } },
    setup: { draw: (_c, step) => ({ form: step === "one", body: html`<p>${H}</p>`, ...(step === "two" ? { wait: H, go: { action: "/hostile/go", label: H, question: H, kind: `hostile.${H}` }, carry: true } : {}) }), save: async () => ({ ok: false, error: H }) },
  };
  const { get, post } = signedIn(snapshot(), {}, { packs: [hostile] });
  assertInert("Today", await (await get("/")).text());
  const refused = await post("/setup/hostile/next", "step=one");
  assert.equal(refused.status, 422);
  assertInert("/setup/hostile/next refused", await refused.text());
  for (const at of ["one", "two", "done", H]) {
    const res = await get(`/setup/hostile?at=${encodeURIComponent(at)}`);
    assert.equal(res.status, 200, at);
    assertInert(`/setup/hostile?at=${at}`, await res.text());
  }
  assertInert("/packs", await (await get("/packs")).text());
});

test("the Packs page keeps a copied pack's state, job output and Update inert; Update goes through the copies", async () => {
  const { PACK_API } = await import("../src/packs/types.ts");
  const manifest = { api: PACK_API, id: "copied", name: H, description: H, domain: "personal" as const };
  const started: string[] = [];
  const copy = { id: "copied", into: H, source: H, commit: H, state: { id: "copied", tracked: true, behind: 2, upstream: [H, "view.ts"], edited: [H], version: H, tag: H, newest: H, notes: [{ version: H, lines: [H, "Fixes the &lt;thing&gt;"] }] }, job: { at: 0, state: "failed" as const, step: H, out: H } };
  const copies = { get: () => new Map([["copied", copy]]), refresh: () => new Map(), update: (id: string) => (started.push(id), { ok: true as const }), listed: () => [], target: () => undefined, add: () => ({ ok: true as const }) };
  const { get, post } = signedIn(snapshot(), {}, { packs: [{ manifest }], copies });
  const out = await (await get("/packs")).text();
  assertInert("/packs", out);
  assert.match(out, / out</, "the newest release");
  assert.match(out, /Update to /);
  assert.match(out, /<summary class="t2">What changed since /);
  assert.match(out, /Fixes the &amp;lt;thing&amp;gt;/, "changelog lines are text, not markup");
  assert.match(out, /action="\/packs\/copied\/update"/);
  assert.equal((await post("/packs/copied/update", {}, { origin: "http://evil.example" })).status, 403);
  assert.deepEqual(started, []);
  const res = await post("/packs/copied/update", {});
  assert.equal(res.status, 303);
  assert.deepEqual(started, ["copied"]);
});

test("the Packs page lists dovre-packs' other packs inert, each Add going through the copies (#88)", async () => {
  const { PACK_API } = await import("../src/packs/types.ts");
  const manifest = { api: PACK_API, id: "copied", name: "Copied", description: "", domain: "personal" as const };
  const added: string[] = [];
  const listed = (id: string, more: object = {}) => ({ id, name: H, description: H, version: "1.0.0", tag: `${id}@1.0.0`, api: PACK_API, needsCore: false, execution: "any" as const, domain: H, ...more });
  const copies = {
    get: () => new Map(),
    refresh: () => new Map(),
    update: () => ({ ok: true as const }),
    listed: () => [listed("fresh"), listed("copied"), listed("newer", { needsCore: true, api: "9.0" }), listed("failed", { job: { at: 0, state: "failed" as const, step: H, out: H } })],
    target: () => H,
    add: (id: string) => (added.push(id), { ok: true as const }),
  };
  const { get, post } = signedIn(snapshot(), {}, { packs: [{ manifest }], copies });
  const out = await (await get("/packs")).text();
  assertInert("/packs", out);
  assert.match(out, /Add from dovre-packs/);
  assert.match(out, /action="\/packs\/fresh\/add"/);
  assert.doesNotMatch(out, /id="add-copied"/, "a pack listed here isn't offered again");
  assert.doesNotMatch(out, /action="\/packs\/newer\/add"/, "one this core can't run has no Add");
  assert.match(out, /needs core API 9\.0/);
  assert.match(out, /not added/);
  assert.equal((await post("/packs/fresh/add", {}, { origin: "http://evil.example" })).status, 403);
  assert.deepEqual(added, []);
  assert.equal((await post("/packs/fresh/add", {})).status, 303);
  assert.equal((await post("/packs/copied/add", {})).status, 303);
  assert.deepEqual(added, ["fresh"], "a pack already here never reaches the copies");
});

test("Report a bug (#384): hostile context stays text; Open on GitHub prefills; File it only in the owners' repos, once", async () => {
  const filed: unknown[] = [];
  const { get, post, calls } = signedIn(snapshot(), { "GET /repos/ACME/inst": { has_issues: true }, "POST /repos/ACME/inst/issues": (b: unknown) => (filed.push(b), { html_url: "https://acme.ghe.com/ACME/inst/issues/9", number: 9 }) }, { env: { INSTANCE_REPO: "ACME/inst" } });
  const q = new URLSearchParams({ from: `/prs?x=${H}`, title: H, what: H, error: H, pack: H });
  const page = await (await get(`/bug?${q}`)).text();
  assertInert("/bug", page);
  assert.match(page, /bergaaberg\/dovre/);
  assert.match(page, /value="core" checked/, "a core page goes to Dovre's repo");
  const fromMenu = await (await get("/bug", { referer: "http://localhost/agents" })).text();
  assert.match(fromMenu, /name="page" value="\/agents"/, "the menu entry reads the page you came from");
  assert.doesNotMatch(await (await get("/bug", { referer: "https://evil.example/x" })).text(), /evil\.example/);
  const link = await post("/bug", { how: "link", where: "core", title: "It broke", what: H, page: "/prs" });
  assert.equal(link.status, 303);
  const u = new URL(link.headers.get("location")!);
  assert.equal(u.origin + u.pathname, "https://acme.ghe.com/bergaaberg/dovre/issues/new");
  assert.equal(u.searchParams.get("title"), "It broke");
  const nonce = "nonce-1234-abcd";
  const outside = await post("/bug", { how: "file", where: "core", title: "It broke", nonce });
  assert.equal(outside.status, 502);
  assertInert("/bug refused", await outside.text());
  assert.ok(!calls.some((c) => c.method === "POST"), "outside the owners: nothing is filed");
  assert.equal((await post("/bug", { how: "file", where: "instance", title: "It broke", nonce }, { origin: "http://evil.example" })).status, 403);
  const ok = await post("/bug", { how: "file", where: "instance", title: "It broke", what: H, nonce });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), `/bug?filed=${encodeURIComponent("https://acme.ghe.com/ACME/inst/issues/9")}`);
  assert.equal((await post("/bug", { how: "file", where: "instance", title: "It broke", nonce })).status, 303);
  assert.equal(filed.length, 1, "the same form files once");
  assert.match(await (await get(ok.headers.get("location")!)).text(), /Filed <a href="https:\/\/acme\.ghe\.com\/ACME\/inst\/issues\/9">ACME\/inst#9<\/a>/);
  assert.doesNotMatch(await (await get(`/bug?filed=${encodeURIComponent("https://evil.example/a/b/issues/1")}`)).text(), /evil\.example/);
});

test("a source that fails says so on the page; the rest still renders", async () => {
  const { get } = signedIn(snapshot({ prs: { ok: false, error: "GHE graphql: 502" } }), {}, { sessions: { live: [session({ title: "Still here" })] } });
  const out = await (await get("/")).text();
  assert.match(out, /Pull requests didn.t load/);
  assert.match(out, /GHE graphql: 502/);
  assert.match(out, /Still here/);
});

test("approve re-checks the run, approves only the environments I may, and logs it", async () => {
  const { post, calls, db, gatherer, get } = signedIn(snapshot({ deploys: { ok: true, value: [deploy()] } }), {
    "GET /repos/ACME/people/actions/runs/10/pending_deployments": [
      { environment: { id: 5, name: "prod" }, current_user_can_approve: true },
      { environment: { id: 6, name: "other" }, current_user_can_approve: false },
    ],
    "POST /repos/ACME/people/actions/runs/10/pending_deployments": null,
  });
  const res = await post("/deploys/approve", { repo: "ACME/people", run: "10" });
  assert.equal(res.status, 303);
  const write = calls.find((c) => c.method === "POST")!;
  assert.deepEqual(write.body, { environment_ids: [5], state: "approved", comment: "Approved from Dovre" });
  assert.equal(gatherer.staled, 1, "it gathers again at once, and the next page waits a moment for it");
  const log = await recentActions(db.DB);
  assert.deepEqual(log.map((a) => [a.kind, a.target, a.ok]), [["deploy.approved", "ACME/people run 10", 1]]);
  const page = await (await get("/deploys")).text();
  assert.match(page, /Approved ACME\/people run 10/);
  assert.match(page, /Approved · updating/, "drawn as decided before the snapshot knows");
  assert.doesNotMatch(page, /action="\/deploys\/approve"/, "no buttons on a run already decided");
  assert.match(page, /<div data-live id="deploys">/, "the list swaps when the gather lands");
});

test("bulk: tick several waiting runs, each re-checked and logged on its own; outside the org refused", async () => {
  const { app, calls, db, get } = signedIn(snapshot({ deploys: { ok: true, value: [deploy(), deploy({ id: 11, repo: "ACME/shop" })] } }), {
    "GET /repos/ACME/people/actions/runs/10/pending_deployments": [{ environment: { id: 5, name: "prod" }, current_user_can_approve: true }],
    "POST /repos/ACME/people/actions/runs/10/pending_deployments": null,
    "GET /repos/ACME/shop/actions/runs/11/pending_deployments": [],
  });
  const page = await (await get("/deploys")).text();
  assert.match(page, /<form id="deploys-bulk" method="post" action="\/deploys\/bulk">/);
  assert.match(page, /form="deploys-bulk" name="pick" value="ACME\/people#10"/);
  const res = await app.request("http://localhost/deploys/bulk", {
    method: "POST",
    headers: { cookie: "u_tk=test-token", origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: "state=approved&pick=ACME%2Fpeople%2310&pick=ACME%2Fshop%2311&pick=evil%2Fx%2312",
  });
  assert.equal(res.status, 303);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1, "only the run still waiting");
  assert.ok(!calls.some((c) => c.path.includes("evil")), "never reaches a URL outside the org");
  const log = await recentActions(db.DB);
  assert.deepEqual(log.map((a) => [a.target, a.ok]), [["ACME/people run 10", 1]]);
  assert.match(await (await get("/deploys")).text(), /Approved 1 of 3\./);
});

test("a run that moved on is left alone", async () => {
  const { post, calls } = signedIn(snapshot(), { "GET /repos/ACME/people/actions/runs/10/pending_deployments": [] });
  await post("/deploys/reject", { repo: "ACME/people", run: "10" });
  assert.ok(!calls.some((c) => c.method === "POST"));
});

test("repos outside the org and odd run ids never reach GHE", async () => {
  const { post, calls } = signedIn(snapshot());
  await post("/deploys/approve", { repo: "evil/repo", run: "10" });
  await post("/deploys/approve", { repo: "ACME/a/../b", run: "10" });
  await post("/deploys/approve", { repo: "ACME/a", run: "10; rm" });
  assert.equal(calls.length, 0);
});

test("reject superseded rejects every older waiting run of that workflow and keeps the newest", async () => {
  const raw = (id: number, created: string, name = "Deploy to PROD") => ({ id, name, display_title: "d", actor: { login: "x" }, created_at: created, html_url: "", head_sha: "0123456789", head_branch: "main" });
  const pending = [{ environment: { id: 5, name: "prod" }, current_user_can_approve: true }];
  const { post, calls } = signedIn(snapshot(), {
    "GET /repos/ACME/people/actions/runs?status=waiting&per_page=100": { workflow_runs: [raw(3, "2026-10-22T00:00:00Z"), raw(2, "2026-10-21T00:00:00Z"), raw(1, "2026-10-20T00:00:00Z"), raw(9, "2026-10-19T00:00:00Z", "Other")] },
    "GET /repos/ACME/people/actions/runs/2/pending_deployments": pending,
    "GET /repos/ACME/people/actions/runs/1/pending_deployments": pending,
    "POST /repos/ACME/people/actions/runs/2/pending_deployments": null,
    "POST /repos/ACME/people/actions/runs/1/pending_deployments": null,
  });
  await post("/deploys/reject-superseded", { repo: "ACME/people", workflow: "Deploy to PROD" });
  const writes = calls.filter((c) => c.method === "POST");
  // Sent a few at a time, so in no particular order.
  assert.deepEqual(writes.map((c) => c.path).sort(), ["/repos/ACME/people/actions/runs/1/pending_deployments", "/repos/ACME/people/actions/runs/2/pending_deployments"]);
  assert.ok(writes.every((c) => (c.body as { state: string }).state === "rejected"));
  assert.match((writes[0]!.body as { comment: string }).comment, /Superseded by run 3/);
});

test("Issues (/tracker): hostile issue text and links stay inert; /issues goes there when it's on", async () => {
  const { issuesPack } = await import("../src/packs/core/issues/index.ts");
  const { testContext } = await import("../src/packs/testing.ts");
  const bad = {
    repo: `ACME/${H}`,
    number: 1,
    title: H,
    url: "javascript:alert(1)",
    state: "OPEN" as const,
    labels: [H],
    author: H,
    assignees: [H],
    comments: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: H,
    milestone: H,
    type: H,
    subIssues: { done: 1, total: 2 },
    prs: [{ key: `${H}#${H}`, state: "OPEN" as const }],
  };
  const pack = issuesPack({
    forge: { host: H, can: ["issues"], viewer: async () => ({ login: "me", name: null }), issues: async () => ({ assigned: [bad], mentioned: [bad], authored: [bad], triage: [bad] }), issue: async () => bad, issueAct: async () => {} },
    owners: () => "ACME",
    newHref: "/issues/new",
    tasks: true,
  });
  await pack.refresh!(testContext({ env: { ISSUES_TRIAGE_REPOS: "ACME/a" } }));
  const { get } = signedIn(snapshot(), {}, { packs: [pack], packEnv: { ISSUES_TRIAGE_REPOS: "ACME/a" } });
  for (const path of ["/", `/search?q=${encodeURIComponent("<")}`, `/tracker?done=close&ref=${encodeURIComponent(H)}`, "/tracker?done=close&ref=ACME%2Fa%231&reason=not_planned", "/tracker", "/tracker?set=mentioned", "/tracker?set=authored", "/tracker?set=triage", `/tracker?set=${encodeURIComponent(H)}`]) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    const out = await res.text();
    assertInert(path, out);
    assert.ok(!out.includes('href="javascript:'), `${path}: a javascript: link got through`);
  }
  const to = await get("/issues");
  assert.equal(to.status, 303);
  assert.equal(to.headers.get("location"), "/tracker");
  const without = signedIn(snapshot());
  assert.equal((await without.get("/issues")).status, 404, "no tracker pack: no /issues");
});

test("Issues actions (#40): the owners' repos only, re-checked, written once, logged; a comment is previewed first", async () => {
  const { issuesPack } = await import("../src/packs/core/issues/index.ts");
  const { testContext } = await import("../src/packs/testing.ts");
  type I = import("../src/forge/types.ts").Issue;
  type A = import("../src/forge/types.ts").IssueAct;
  const now: Record<string, I> = {};
  const mk = (n: number, o: Partial<I> = {}): I => ({ repo: "ACME/a", number: n, title: `Issue ${n}`, url: `https://github.com/ACME/a/issues/${n}`, state: "OPEN", labels: [], author: "x", assignees: [], comments: 0, createdAt: "2026-10-24T00:00:00Z", updatedAt: "2026-10-24T00:00:00Z", prs: [], ...o });
  now["1"] = mk(1);
  now["2"] = mk(2, { state: "CLOSED" });
  const asked: string[] = [];
  const acts: A[] = [];
  const pack = issuesPack({
    forge: {
      host: "github.com",
      can: ["issues"],
      viewer: async () => ({ login: "me", name: null }),
      issues: async () => ({ assigned: [], mentioned: [now["1"]!], authored: [], triage: [] }),
      issue: async (repo, n) => {
        asked.push(`${repo}#${n}`);
        return now[String(n)];
      },
      issueAct: async (a) => {
        acts.push(a);
      },
    },
    owners: () => "ACME",
    login: () => "me",
  });
  await pack.refresh!(testContext());
  const { get, post, db } = signedIn(snapshot(), {}, { packs: [pack] });

  const page = await (await get("/tracker?set=mentioned")).text();
  assert.match(page, /Assign me/);
  assert.match(page, /action="\/tracker\/act"/);
  assert.doesNotMatch(page, /Start a task/, "tasks only where they start (local)");

  const res = await post("/tracker/act", { kind: "assign", repo: "ACME/a", number: "1", set: "mentioned" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/tracker?set=mentioned&done=assign&ref=ACME%2Fa%231");
  assert.deepEqual(acts, [{ kind: "assign", repo: "ACME/a", number: 1, login: "me" }]);
  assert.equal(pack.kept()?.sets?.assigned[0]?.number, 1, "shown as mine before the next read");
  assert.match(await (await get("/tracker?set=mentioned&done=assign&ref=ACME%2Fa%231")).text(), /Assigned ACME\/a#1 to you/);

  assert.equal((await post("/tracker/act", { kind: "reopen", repo: "ACME/a", number: "1" })).status, 409, "it's open: nothing to reopen");
  assert.equal((await post("/tracker/act", { kind: "close", reason: "completed", repo: "ACME/a", number: "2" })).status, 409);
  assert.equal((await post("/tracker/act", { kind: "close", reason: "completed", repo: "evil/repo", number: "1" })).status, 400);
  assert.equal((await post("/tracker/act", { kind: "close", reason: "completed", repo: "ACME/a", number: "1" }, { origin: "http://evil.example" })).status, 403);
  assert.deepEqual(asked, ["ACME/a#1", "ACME/a#1", "ACME/a#2"], "the outside repo and the cross-site post never reach the forge");
  assert.equal(acts.length, 1);

  const preview = await post("/tracker/comment", { repo: "ACME/a", number: "1", set: "mentioned", body: H });
  assert.equal(preview.status, 200);
  const pv = await preview.text();
  assertInert("/tracker/comment", pv);
  assert.match(pv, /Post comment/);
  assert.equal(acts.length, 1, "a preview writes nothing");
  assert.equal((await post("/tracker/act", { kind: "comment", repo: "ACME/a", number: "1", body: H })).status, 303);
  assert.deepEqual(acts[1], { kind: "comment", repo: "ACME/a", number: 1, body: H });

  const closed = await post("/tracker/act", { kind: "close", reason: "not_planned", repo: "ACME/a", number: "1", set: "mentioned" });
  assert.equal(closed.headers.get("location"), "/tracker?set=mentioned&done=close&ref=ACME%2Fa%231&reason=not_planned");
  assert.deepEqual(pack.kept()?.sets?.mentioned, [], "a closed issue leaves the open sets at once");
  const after = await (await get(closed.headers.get("location")!)).text();
  assert.match(after, /Closed ACME\/a#1 \(not planned\)/);
  assert.match(after, /name="kind" value="reopen"/);

  const log = await recentActions(db.DB);
  assert.deepEqual(log.map((a) => [a.kind, a.target, a.ok]).reverse(), [
    ["issues.assign", "ACME/a#1", 1],
    ["issues.reopen", "ACME/a#1", 0],
    ["issues.close", "ACME/a#2", 0],
    ["issues.comment", "ACME/a#1", 1],
    ["issues.close", "ACME/a#1", 1],
  ]);
});

test("What Dovre sends (#145): the catalog, what machines sent and this machine's record; hostile names stay text; the JSON is a download", async () => {
  const now = Date.now();
  const day = now - (now % (24 * 3600_000));
  const hosted = signedIn(snapshot(), {}, { sent: async () => ({ hosted: true, received: [{ day, machine: H, name: H, kind: "state", count: 3, bytes: 900 }] }) });
  let res = await hosted.get("/settings/sent");
  assert.equal(res.status, 200);
  let out = await res.text();
  assertInert("/settings/sent hosted", out);
  assert.match(out, /Every call Dovre can make home/);
  assert.match(out, /What your machines sent here/);
  assert.match(out, /state ×3 \(900 B\)/);

  const local = signedIn(snapshot(), {}, {
    sent: async () => ({ hosted: false, machine: { file: H, calls: [{ k: "call", at: now, host: H, path: H, method: "POST", purpose: H, bytes: 5, fields: [H], status: 200 }], frames: [{ day, host: H, kind: "ping", count: 2, bytes: 8 }] } }),
  });
  res = await local.get("/settings/sent");
  out = await res.text();
  assertInert("/settings/sent local", out);
  assert.match(out, /Calls this machine&#39;s bridge made|Calls this machine's bridge made/);
  assert.doesNotMatch(out, /What your machines sent here/);

  res = await local.get("/settings/sent.json");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") ?? "", /attachment; filename="dovre-sent.json"/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const j = (await res.json()) as { catalog: unknown[]; machine: { calls: unknown[] } };
  assert.ok(j.catalog.length >= 5);
  assert.equal(j.machine.calls.length, 1);

  // Without a record (and when reading it fails), the page still says what can be sent.
  const failing = signedIn(snapshot(), {}, { sent: async () => Promise.reject(new Error("unreadable")) });
  out = await (await failing.get("/settings/sent")).text();
  assert.match(out, /No record here/);
  // Found in Settings' search.
  assert.match(await (await local.get("/settings?q=telemetry")).text(), /What Dovre sends/);
});

test("Side by side (#242): hostile runs and what they said stay text; an unknown pair is gone, a malformed one 404s", async () => {
  const run = (o: Partial<Run>): Run => ({ id: "r1", harness: "claude", forked: false, cwd: `/code/${H}`, repo: H, prompt: H, mode: "default", model: H, allowed: [], status: "done", startedAt: 1000, endedAt: 9000, events: [{ t: "text", text: `${H} [x](javascript:alert(1))` }], partial: "", cost: 0.1, pair: "0a1b2c3d", diff: { files: 1, add: 1, del: 0 }, ...o });
  const runs = [run({}), run({ id: "r2", harness: "codex", status: "running", events: [] })];
  const desk = { view: () => ({ here: true, online: true, harnesses: ["claude", "codex"], runs, workDir: "/w" }), repos: async () => [], run: async (id: string) => runs.find((r) => r.id === id) } as never;
  const { get } = signedIn(snapshot(), {}, { desk });
  const res = await get("/agents/pair/0a1b2c3d");
  assert.equal(res.status, 200);
  const out = await res.text();
  assertInert("/agents/pair", out);
  assert.ok(!out.includes('href="javascript:'), "a javascript: link got through");
  assert.equal((await get("/agents/pair/ffffffff")).status, 404);
  assert.equal((await get(`/agents/pair/${encodeURIComponent(H)}`)).status, 404);
});

test("without the Moved pack (dovre-packs since #465), core links nowhere it'd 404", async () => {
  const { get } = signedIn(snapshot());
  assert.equal((await get("/movement")).status, 404);
  const today = await (await get("/")).text();
  assert.doesNotMatch(today, /href="\/movement"/, "not on Today or in the menu");
  assert.match(today, /<meta name="u-go-off" content="[^"]*\bm\b/, "g m does nothing");
  assert.doesNotMatch(await (await get("/search?q=timeline")).text(), /href="\/movement"/);
});

test("frames: https origins, and http only for this machine on a port", async () => {
  const { frameOrigin } = await import("../src/packs/registry.ts");
  assert.equal(frameOrigin("https://a.io/x/y"), "https://a.io");
  assert.equal(frameOrigin("http://localhost:4849/"), "http://localhost:4849");
  assert.equal(frameOrigin("http://127.0.0.1:4849"), "http://127.0.0.1:4849");
  for (const bad of ["http://a.io", "http://localhost", "http://127.0.0.2:4849", "http://localhost.a.io:80", "javascript:alert(1)", "https://u:p@a.io", "*", 3, "https://*.a.io"]) assert.equal(frameOrigin(bad), undefined, String(bad));
});

test("Watch: the runs going now side by side, hostile prompts and what they said stay text; the one waiting on me comes first", async () => {
  const run = (o: Partial<Run>): Run => ({ id: "r1", harness: "claude", forked: false, cwd: `/code/${H}`, repo: H, prompt: H, mode: "default", model: H, allowed: [], status: "running", startedAt: 1000, events: [{ t: "text", text: `${H} [x](javascript:alert(1))` }], partial: "", cost: 0.1, sessionId: "s1", ...o });
  const runs = [run({}), run({ id: "r2", sessionId: "s2", startedAt: 500, prompt: "second", events: [{ t: "denied", tool: "Bash", input: {} } as never] }), run({ id: "r3", sessionId: "s3", status: "done", prompt: "finished" })];
  const desk = { view: () => ({ here: true, online: true, harnesses: ["claude"], runs, workDir: "/w" }), repos: async () => [], run: async (id: string) => runs.find((r) => r.id === id) } as never;
  const { get } = signedIn(snapshot(), {}, { desk });
  const res = await get("/agents/watch");
  assert.equal(res.status, 200);
  const out = await res.text();
  assertInert("/agents/watch", out);
  assert.ok(!out.includes('href="javascript:'), "a javascript: link got through");
  assert.equal((out.match(/class="watch-col/g) ?? []).length, 2, "only the running ones");
  assert.match(out, /class="watch-col is-waiting"/, "the waiting one is marked");
  assert.ok(out.indexOf("watch-col is-waiting") < out.indexOf('class="watch-col"'), "and comes first");
  assert.doesNotMatch(out, /finished/);
  assert.match(await (await get("/agents")).text(), /href="\/agents\/watch"/, "Agents links to it while runs go");
});

test("canary escapes hostile fixture values in every layout and terminal output", async () => {
  const { catalog } = await import("../src/canary/model.ts");
  const { renderWorkspacePage } = await import("../src/canary/view.ts");
  const hostile = H + "<script>alert(1)</script>javascript:alert(1)";
  const { checkout } = await import("../src/canary/checkout.ts");
  const local = checkout(["a".repeat(40), "12345", hostile, ""].join("\0"));
  for (const v of local.values()) for (const terminal of [false, true]) {
    const out = String(await renderWorkspacePage(local, v, terminal));
    assertInert(v.command, out);
    assert.doesNotMatch(out, /<script>|href="javascript:| style="/i);
  }
  const views = catalog();
  for (const v of views.values()) {
    v.title = hostile;
    v.summary = hostile;
    for (const group of v.sections) for (const r of group.rows) r.title = hostile;
  }
  for (const v of views.values()) for (const terminal of [false, true]) {
    const out = String(await renderWorkspacePage(views, v, terminal));
    assertInert(v.command, out);
    assert.match(out, /&lt;script&gt;alert/);
    assert.doesNotMatch(out, /<script>|href="javascript:| style="/i);
  }
});

test("interactive canary controls escape untrusted session titles and action metadata", async () => {
  const { catalog } = await import("../src/canary/model.ts");
  const { renderWorkspacePage } = await import("../src/canary/view.ts");
  const views = catalog();
  const hostile = H + "<script>alert(1)</script>javascript:alert(1)";
  const v = views.get("packs tasks show FJ-82")!;
  v.title = hostile;
  v.rex = { kind: "review", repo: hostile, version: hostile, agents: ["claude"] };
  for (const terminal of [false, true]) {
    const out = String(await renderWorkspacePage(views, v, terminal));
    assertInert("interactive", out);
    assert.match(out, /&lt;script&gt;alert/);
    assert.doesNotMatch(out, /<script>|action="javascript:| style="/i);
  }
});
