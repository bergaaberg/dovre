import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { blocksToText, validateBlocks, type TabsBlock } from "../src/canary/blocks.ts";
import { createWorkspaceHost } from "../src/canary/host.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createShellPrefs } from "../src/canary/prefs.ts";
import { renderTerminalBlocks } from "../src/canary/render-terminal.ts";
import { createTasksStore, tasksPack } from "../src/canary/tasks.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";

const cookie = { cookie: "dovre_canary=tok" };
const formHeaders = {
  ...cookie,
  origin: "http://localhost",
  "content-type": "application/x-www-form-urlencoded",
};

const home = (): View[] => [
  { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
];

test("validateBlocks enforces tabs block schema and limits", () => {
  const valid: TabsBlock = {
    kind: "tabs",
    title: "Views",
    items: [
      { label: "List", command: "packs tasks", count: 3, active: true },
      { label: "Board", command: "packs tasks board", count: 3, tone: "accent" },
    ],
  };
  assert.equal(validateBlocks([valid]).length, 1);
  assert.throws(() => validateBlocks([{ kind: "tabs", items: [] }]), /Invalid tabs items/);
  assert.throws(() => validateBlocks([{ kind: "tabs", items: [{ label: "Bad", command: "packs tasks", count: -1 }] }]), /Invalid tab count/);
  assert.throws(() => validateBlocks([{ kind: "tabs", items: [{ label: "Bad", command: "javascript:alert(1)" }] }]));
  assert.match(blocksToText([valid]).join("\n"), /\*List \(3\) \| Board \(3\)/);
  assert.match(String(renderTerminalBlocks([valid], (c) => `/?q=${c}`, "packs tasks")), /Board/);
});

test("tasksPack renders clickable filter chips across List and Board views", async () => {
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv() });
  await store.migrate();
  await store.create({ title: "Fix CSS", kind: "bug", status: "doing", repo: "owner/app" }, "");
  const data = await store.list("");
  const views = workspace("T", [tasksPack({ ...data, viewer: "" })], home);
  const html = String(renderWorkspacePage(views, views.get("packs tasks")!, false));
  assert.match(html, /class="cx-tabs-bar"/);
  assert.match(html, /aria-current="page"><span>List<\/span>/);
  assert.match(html, /<span>Board<\/span>/);
  assert.match(html, /<span>Running<\/span><small class="cx-tab-count">1<\/small>/);
  assert.doesNotMatch(html, /\sstyle="/i);
});

test("createShellPrefs persists skin and activeRepo across requests", async () => {
  const kv = createMemoryKv();
  const prefs = createShellPrefs(kv);
  const host = await createWorkspaceHost({
    repos: ["owner/alpha", "owner/beta"],
    owners: "owner",
    checkouts: [
      { repo: "owner/alpha", cwd: "/tmp/alpha", label: "alpha" },
      { repo: "owner/beta", cwd: "/tmp/beta", label: "beta" },
    ],
    activeRepo: "owner/alpha",
    loadGit: async () => "",
  });
  const app = createWorkspaceApp((routes, q) => routes.find((r) => r === q), "tok", host.current(), undefined, undefined, host, prefs);

  // Explicit skin=workbench persists for future requests without query param.
  await app.request("/?q=now&skin=workbench", { headers: cookie });
  const later = await (await app.request("/?q=now", { headers: cookie })).text();
  assert.match(later, /data-skin="workbench"/);

  // Only the switch names a skin: any other link would choose it again from an old tab.
  assert.equal(later.match(/[?&;]skin=/g)?.length, 1);
  assert.doesNotMatch(later, /name="skin"/);

  // The switch's own links, there and back and there again, each kept.
  let html = later;
  for (const skin of ["editorial", "workbench"]) {
    const href = html.match(/class="cx-skin-toggle" data-kept href="([^"]+)"/)![1].replaceAll("&amp;", "&");
    assert.match(await (await app.request(href, { headers: cookie })).text(), new RegExp(`data-skin="${skin}"`));
    html = await (await app.request("/?q=now", { headers: cookie })).text();
    assert.match(html, new RegExp(`data-skin="${skin}"`));
  }

  // Switching checkout persists activeRepo.
  const sw = await app.request("/checkout", {
    method: "POST",
    headers: formHeaders,
    body: new URLSearchParams({ repo: "owner/beta", q: "now", mode: "workspace" }).toString(),
  });
  assert.equal(sw.status, 303);
  assert.deepEqual(await prefs.get(""), { skin: "workbench", activeRepo: "owner/beta" });
});
