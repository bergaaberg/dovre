import assert from "node:assert/strict";
import { test } from "node:test";
import { createCanary } from "../src/canary/app.ts";
import { catalog } from "../src/canary/model.ts";
import { canaryPage } from "../src/canary/view.ts";

const headers = { cookie: "dovre_canary=tok" };

test("/canary.js includes progressive partial-swap handling for desktop inspector and POST /act", async () => {
  const app = createCanary((routes, q) => routes.find((r) => r === q), "tok", catalog());
  const res = await app.request("/canary.js", { headers });
  assert.equal(res.status, 200);
  const js = await res.text();
  assert.match(js, /history\.pushState/);
  assert.match(js, /popstate/);
  assert.match(js, /form\[action="\/act"\]/);
  assert.match(js, /form\[action="\/checkout"\]/);
  assert.match(js, /preserveScroll/);
  assert.match(js, /window\.scrollTo/);
  assert.match(js, /cx-stream-log/);
});

test("Workspace views expose stable partial-swap landmarks without inline styles", () => {
  const views = catalog();
  const listHtml = String(canaryPage(views, views.get("packs tasks")!, false));
  assert.match(listHtml, /class="cx-frame"/);
  assert.match(listHtml, /<aside>/);
  assert.match(listHtml, /<main>/);
  assert.match(listHtml, /class="cx-skin-toggle"/);
  assert.doesNotMatch(listHtml, /\sstyle="/i);

  const detailHtml = String(canaryPage(views, views.get("packs tasks show FJ-82")!, false, false, "packs tasks"));
  assert.match(detailHtml, /class="cx-inspect"/);
  assert.match(detailHtml, /class="cx-step"/);
  assert.match(detailHtml, /data-return/);
  assert.doesNotMatch(detailHtml, /\sstyle="/i);
});
