import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { composableFixtures } from "../src/canary/blocks.ts";
import { plain } from "../src/canary/model.ts";
import { workspace, type Pack, type View } from "../src/canary/pack.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

function buildFixtureWorkspace() {
  const { reviewsPack, boardPack } = composableFixtures();
  const emptyPack: Pack = {
    id: "empty",
    name: "Empty pack",
    icon: "box",
    about: "Demonstrates empty tables and column groups.",
    entries: [],
    page: {
      blocks: [
        {
          kind: "table",
          title: "Queue",
          columns: [{ key: "name", label: "Name", priority: "primary" }],
          rows: [],
          empty: "Nothing queued right now.",
        },
        {
          kind: "columns",
          title: "Stages",
          columns: [{ title: "Ready", items: [], empty: "No items ready." }],
        },
      ],
    },
  };
  return workspace("Fixtures", [reviewsPack, boardPack, emptyPack], (): View[] => [
    { command: "now", title: "Now", summary: "Right now", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
  ]);
}

test("renders two distinct composable packs across Workspace, inspector, Terminal, CLI, and JSON", async () => {
  const views = buildFixtureWorkspace();
  const reviews = views.get("packs reviews")!;
  const board = views.get("packs board")!;
  const reviewDetail = views.get("packs reviews show web-415")!;
  const taskDetail = views.get("packs board show T-201")!;

  const reviewsHtml = String(renderWorkspacePage(views, reviews, false));
  assert.match(reviewsHtml, /class="cx-metrics"/);
  assert.match(reviewsHtml, /class="cx-bar-svg"/);
  assert.match(reviewsHtml, /class="cx-table-wrap"/);
  assert.match(reviewsHtml, /class="cx-col-secondary"/);
  assert.match(reviewsHtml, /class="cx-badge cx-tone-bad"/);
  assert.match(reviewsHtml, /q=packs\+reviews\+show\+web-415/);
  assert.doesNotMatch(reviewsHtml, /\sstyle="/i);

  const boardHtml = String(renderWorkspacePage(views, board, false));
  assert.match(boardHtml, /class="cx-columns"/);
  assert.match(boardHtml, /class="cx-card"/);
  assert.match(boardHtml, /class="cx-meta"/);
  assert.match(boardHtml, /q=packs\+board\+show\+T-201/);
  assert.doesNotMatch(boardHtml, /\sstyle="/i);

  const detailHtml = String(renderWorkspacePage(views, reviewDetail, false, false, "packs reviews"));
  assert.match(detailHtml, /class="cx-props"/);
  assert.match(detailHtml, /<code>northwind\/web<\/code>/);

  const taskDetailHtml = String(renderWorkspacePage(views, taskDetail, false, false, "packs board"));
  assert.match(taskDetailHtml, /Checklist/);
  assert.match(taskDetailHtml, /q=packs\+reviews\+show\+web-415/);

  // Terminal uses sequential data-number indices matching canonical commands.
  const termHtml = String(renderWorkspacePage(views, reviews, true));
  const numbers = [...termHtml.matchAll(/data-number="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(numbers, [1, 2, 3, 4, 5]);
  assert.match(termHtml, /q=packs\+reviews\+show\+web-415&amp;mode=terminal/);
  assert.doesNotMatch(termHtml, /\sstyle="/i);

  // CLI plain() uses blocksToText reading order with canonical commands.
  const cli = plain(reviews);
  assert.match(cli, /OVERVIEW/);
  assert.match(cli, /CHECK STATUS/);
  assert.match(cli, /PULL REQUESTS/);
  assert.match(cli, /→ packs reviews show web-415/);

  // JSON endpoint preserves structured blocks unchanged.
  const app = createWorkspaceApp((routes, input) => (routes.includes(input) ? input : undefined), "tok", views);
  const res = await app.request("http://localhost/api/view?q=packs+reviews", {
    headers: { Cookie: "dovre_canary=tok" },
  });
  assert.equal(res.status, 200);
  const json = await res.json() as View;
  assert.equal(json.blocks?.length, 3);
  assert.equal(json.blocks?.[0].kind, "metrics");
});

test("renders empty states and keeps long text and special characters escaped", () => {
  const views = buildFixtureWorkspace();
  const emptyView = views.get("packs empty")!;
  const htmlOut = String(renderWorkspacePage(views, emptyView, false));
  assert.match(htmlOut, /class="cx-empty">Nothing queued right now\.</);
  assert.match(htmlOut, /class="cx-empty">No items ready\.</);

  const termEmpty = String(renderWorkspacePage(views, emptyView, true));
  assert.match(termEmpty, /Nothing queued right now\./);
  assert.match(termEmpty, /No items ready\./);

  const cliEmpty = plain(emptyView);
  assert.match(cliEmpty, /Nothing queued right now\./);
  assert.match(cliEmpty, /No items ready\./);

  const specialViews = workspace("Special", [{
    id: "notes",
    name: "Notes",
    icon: "box",
    about: "Long text & quotes",
    entries: [{
      id: "n-1",
      title: 'A "quoted" & very long note ' + "word ".repeat(15),
      note: "Checks & balance",
      detail: "Detail",
      group: "All",
      properties: [{ label: "Summary", value: '5 < 10 & "ok"' }],
    }],
  }], (): View[] => [
    { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
  ]);
  const noteHtml = String(renderWorkspacePage(specialViews, specialViews.get("packs notes show n-1")!, false));
  assert.match(noteHtml, /5 &lt; 10 &amp; &quot;ok&quot;/);
  assert.doesNotMatch(noteHtml, /\sstyle="/i);
});
