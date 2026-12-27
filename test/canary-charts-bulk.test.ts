import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import {
  blocksToSections,
  blocksToText,
  validateActions,
  validateBlocks,
  type ChartBlock,
} from "../src/canary/blocks.ts";
import { plain } from "../src/canary/model.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

const sparkline: ChartBlock = {
  kind: "chart",
  variant: "sparkline",
  title: "Latency",
  labels: ["Mon", "Tue", "Wed", "Thu"],
  series: [{ label: "p95", values: [120, 95, 110, 88], tone: "ok" }],
  unit: "ms",
};

const grouped: ChartBlock = {
  kind: "chart",
  variant: "columns",
  title: "Signups vs Churn",
  labels: ["W1", "W2", "W3"],
  series: [
    { label: "Signups", values: [14, 22, 18], tone: "accent" },
    { label: "Churn", values: [2, 1, 3], tone: "bad" },
  ],
};

const stacked: ChartBlock = {
  kind: "chart",
  variant: "stacked",
  title: "Deploy Outcomes",
  labels: ["W1", "W2", "W3"],
  series: [
    { label: "Succeeded", values: [8, 12, 9], tone: "ok" },
    { label: "Failed", values: [1, 0, 2], tone: "bad" },
  ],
};

test("validateBlocks validates chart variants and rejects invalid data", () => {
  const ok = validateBlocks([sparkline, grouped, stacked]);
  assert.equal(ok.length, 3);

  assert.throws(() => validateBlocks([{ ...sparkline, variant: "pie" }]), /variant/);
  assert.throws(() => validateBlocks([{ ...sparkline, labels: [] }]), /labels/);
  assert.throws(() => validateBlocks([{ ...sparkline, series: [{ label: "p95", values: [1, 2] }] }]), /length/);
  assert.throws(() => validateBlocks([{ ...sparkline, series: [{ label: "p95", values: [1, 2, 3, Number.NaN] }] }]), /finite/);
  assert.throws(() => validateBlocks([{ ...stacked, series: [{ label: "Ok", values: [-1, 2, 3] }] }]), /non-negative/);
  assert.throws(() => validateBlocks([{ ...sparkline, labels: ["<b>x</b>", "b", "c", "d"] }]), /HTML/);
});

test("validateActions validates optional bulk action descriptors", () => {
  const valid = validateActions([{
    id: "approve-many",
    op: "deploys.bulk_approve",
    label: "Approve selected",
    question: "Approve all selected runs?",
    writeKind: "deploy.approve",
    version: "v1",
    bulk: { paramName: "run_ids", maxItems: 20, itemLabel: "runs" },
  }]);
  assert.deepEqual(valid[0].bulk, { paramName: "run_ids", maxItems: 20, itemLabel: "runs" });

  assert.throws(() => validateActions([{
    id: "bad-param",
    op: "deploys.bulk",
    label: "Bulk",
    question: "Run?",
    writeKind: "deploy.approve",
    version: "v1",
    bulk: { paramName: "BAD KEY!" },
  }]), /paramName/);

  assert.throws(() => validateActions([{
    id: "too-many",
    op: "deploys.bulk",
    label: "Bulk",
    question: "Run?",
    writeKind: "deploy.approve",
    version: "v1",
    bulk: { paramName: "ids", maxItems: 51 },
  }]), /maxItems/);
});

test("renders sparkline, columns, and stacked charts across Workspace, Terminal, CLI, and JSON", async () => {
  const views = workspace("Charts", [{
    id: "metrics",
    name: "Metrics",
    icon: "health",
    about: "Dense ops charts.",
    entries: [],
    page: { blocks: [sparkline, grouped, stacked] },
  }], (): View[] => [
    { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
  ]);

  const view = views.get("packs metrics")!;
  const wsHtml = String(renderWorkspacePage(views, view, false));
  assert.match(wsHtml, /class="cx-chart-svg"/);
  assert.match(wsHtml, /<polyline class="cx-chart-line cx-tone-ok"/);
  assert.match(wsHtml, /<rect class="cx-chart-bar cx-tone-accent"/);
  assert.match(wsHtml, /<rect class="cx-chart-bar cx-tone-bad"/);
  assert.doesNotMatch(wsHtml, /\sstyle="/i);

  const termHtml = String(renderWorkspacePage(views, view, true));
  assert.match(termHtml, /latest 88 ms \(min 88, max 120\)/);

  const cli = plain(view);
  assert.match(cli, /LATENCY/);
  assert.match(cli, /p95: latest 88 ms \(min 88, max 120\)/);
  assert.match(blocksToText([grouped]).join("\n"), /Signups: latest 18/);
  assert.equal(blocksToSections([stacked])[0].title, "Deploy Outcomes");

  const app = createWorkspaceApp((_, q) => q, "tok", views);
  const res = await app.request("http://localhost/api/view?q=packs+metrics", {
    headers: { Cookie: "dovre_canary=tok" },
  });
  assert.equal(res.status, 200);
  const json = await res.json() as View;
  assert.equal(json.blocks?.length, 3);
  assert.equal(json.blocks?.[0].kind, "chart");
});
