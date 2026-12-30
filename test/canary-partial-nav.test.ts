import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { catalog } from "../src/canary/model.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

const headers = { cookie: "dovre_canary=tok" };

test("/canary.js includes progressive partial-swap handling for desktop inspector and POST /act", async () => {
  const app = createWorkspaceApp((routes, q) => routes.find((r) => r === q), "tok", catalog());
  const res = await app.request("/canary.js", { headers });
  assert.equal(res.status, 200);
  const js = await res.text();
  assert.match(js, /history\.pushState/);
  assert.match(js, /popstate/);
  assert.match(js, /form\[action="\/act"\]/);
  assert.match(js, /form\[action="\/checkout"\]/);
  assert.match(js, /form\[action="\/rex"\]/);
  assert.match(js, /preserveScroll/);
  assert.match(js, /window\.scrollTo/);
  assert.match(js, /cx-stream-log/);
  // A press that was overtaken by another must not load its own page: each looks at its own signal.
  assert.doesNotMatch(js, /navController\.signal/);
  assert.match(js, /if \(navController === mine\) delete root\.dataset\.going/);
});

test("Workspace views expose stable partial-swap landmarks without inline styles", () => {
  const views = catalog();
  const listHtml = String(renderWorkspacePage(views, views.get("packs tasks")!, false));
  assert.match(listHtml, /class="cx-frame"/);
  assert.match(listHtml, /<aside>/);
  assert.match(listHtml, /<main>/);
  assert.match(listHtml, /class="cx-skin-toggle"/);
  assert.doesNotMatch(listHtml, /\sstyle="/i);

  const detailHtml = String(renderWorkspacePage(views, views.get("packs tasks show FJ-82")!, false, false, "packs tasks"));
  assert.match(detailHtml, /class="cx-inspect"/);
  assert.match(detailHtml, /class="cx-step"/);
  assert.match(detailHtml, /data-return/);
  assert.doesNotMatch(detailHtml, /\sstyle="/i);
});

test("a record and its list scroll on their own, and keep their place across swaps", async () => {
  const app = createWorkspaceApp((routes, q) => routes.find((r) => r === q), "tok", catalog());
  const css = await (await app.request("/canary.css", { headers })).text();
  assert.match(css, /\.cx-inspect > \* \{[^}]*overflow-y: auto/);
  assert.doesNotMatch(css, /\.cx-inspect article \{[^}]*sticky/, "a record taller than the window can't stick");
  const js = await (await app.request("/canary.js", { headers })).text();
  assert.equal(js.match(/= capturePanes\(\)/g)?.length, 2, "navigation and live updates");
  assert.match(js, /closest\?\.\("\.cx-rex summary"\)[\s\S]{0,200}scrollIntoView\(\{ block: "nearest"/, "a question opened under the edge comes into view");
  assert.match(js, /if \(form\.dataset\.sending\) return;/, "a second press waits for the first");
  assert.equal(js.match(/ restorePanes\(panes\)/g)?.length, 2);
  const views = catalog();
  const html = String(renderWorkspacePage(views, views.get("packs tasks show FJ-82")!, false, false, "packs tasks"));
  assert.match(html, /<article id="cx-record" tabindex="0"/);
});
