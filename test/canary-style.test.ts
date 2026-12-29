import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { catalog } from "../src/canary/model.ts";
import { renderBlocks } from "../src/canary/render-blocks.ts";
import { renderWorkspacePage, normalizeSkin } from "../src/canary/view.ts";
import { CANARY_STYLE, STYLE } from "../src/ui/style.ts";

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function blockOf(selector: string): string {
  const idx = CANARY_STYLE.indexOf(selector + " {");
  assert.ok(idx >= 0, `missing selector block: ${selector}`);
  const start = CANARY_STYLE.indexOf("{", idx);
  const end = CANARY_STYLE.indexOf("}", start);
  return CANARY_STYLE.slice(start + 1, end);
}

function extractTokens(block: string): Record<string, { light: string; dark: string }> {
  const out: Record<string, { light: string; dark: string }> = {};
  for (const m of block.matchAll(/(--cx-[a-z-]+)\s*:\s*([^;]+);/g)) {
    const val = m[2].trim();
    const ld = /^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/i.exec(val);
    if (ld) out[m[1]] = { light: ld[1], dark: ld[2] };
    else if (/^#[0-9a-f]{6}$/i.test(val)) out[m[1]] = { light: val, dark: val };
  }
  return out;
}

function checkPalette(name: string, tokens: Record<string, { light: string; dark: string }>, mode: "light" | "dark") {
  const pick = (k: string) => {
    const t = tokens[k];
    assert.ok(t, `${name} missing token ${k}`);
    return t[mode];
  };
  const pairs: [string, string, string][] = [
    ["ink/bg", pick("--cx-ink"), pick("--cx-bg")],
    ["ink/surface", pick("--cx-ink"), pick("--cx-surface")],
    ["ink/raised", pick("--cx-ink"), pick("--cx-raised")],
    ["ink/wash", pick("--cx-ink"), pick("--cx-accent-wash")],
    ["muted/bg", pick("--cx-muted"), pick("--cx-bg")],
    ["muted/surface", pick("--cx-muted"), pick("--cx-surface")],
    ["accent/bg", pick("--cx-accent"), pick("--cx-bg")],
    ["accent/surface", pick("--cx-accent"), pick("--cx-surface")],
    ["accent/wash", pick("--cx-accent"), pick("--cx-accent-wash")],
    ["accent-ink/accent", pick("--cx-accent-ink"), pick("--cx-accent")],
    ["ok/bg", pick("--cx-ok"), pick("--cx-bg")],
    ["ok/surface", pick("--cx-ok"), pick("--cx-surface")],
    ["warn/bg", pick("--cx-warn"), pick("--cx-bg")],
    ["warn/surface", pick("--cx-warn"), pick("--cx-surface")],
    ["bad/bg", pick("--cx-bad"), pick("--cx-bg")],
    ["bad/surface", pick("--cx-bad"), pick("--cx-surface")],
  ];
  for (const [label, fg, bg] of pairs) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, `${name} ${label} contrast ${ratio.toFixed(2)} < 4.5 (${fg} on ${bg})`);
  }
}

test("editorial, workbench, and dark terminal palettes meet WCAG AA (>= 4.5:1)", () => {
  const editorial = extractTokens(blockOf(".cx"));
  const workbench = extractTokens(blockOf('.cx[data-skin="workbench"]'));
  const terminal = extractTokens(blockOf('.cx[data-terminal="true"]'));

  checkPalette("editorial-light", editorial, "light");
  checkPalette("editorial-dark", editorial, "dark");
  checkPalette("workbench-light", workbench, "light");
  checkPalette("workbench-dark", workbench, "dark");
  checkPalette("terminal-dark", terminal, "dark");

  // Terminal rule must appear after workbench so dark terminal palette always wins.
  assert.ok(
    CANARY_STYLE.indexOf('.cx[data-terminal="true"]') > CANARY_STYLE.indexOf('.cx[data-skin="workbench"]'),
    "terminal block must follow workbench block",
  );
});

test("text keeps its contrast on Soft's tints, one on another", () => {
  const mix = (fg: string, bg: string, pct: number) =>
    "#" + [1, 3, 5].map((i) => Math.round((parseInt(fg.slice(i, i + 2), 16) * pct + parseInt(bg.slice(i, i + 2), 16) * (100 - pct)) / 100).toString(16).padStart(2, "0")).join("");
  const pct = (token: string) => {
    const m = new RegExp(`${token}: color-mix\\(in srgb, var\\(--cx-[a-z]+\\) (\\d+)%, transparent\\)`).exec(CANARY_STYLE);
    assert.ok(m, `missing tint ${token}`);
    return Number(m[1]);
  };
  const palettes = [
    ["editorial", extractTokens(blockOf(".cx")), ["light", "dark"]],
    ["workbench", extractTokens(blockOf('.cx[data-skin="workbench"]')), ["light", "dark"]],
    ["terminal", extractTokens(blockOf('.cx[data-terminal="true"]')), ["dark"]],
  ] as const;
  for (const [name, tokens, modes] of palettes) for (const mode of modes) {
    const c = (k: string) => tokens[`--cx-${k}`][mode];
    const check = (what: string, fg: string, bg: string) => {
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `${name}-${mode} ${what}: ${ratio.toFixed(2)} < 4.5`);
    };
    for (const ground of ["bg", "surface", "raised"]) {
      const fill = mix(c("ink"), c(ground), pct("--cx-fill"));
      check(`muted on fill on ${ground}`, c("muted"), fill);
      check(`accent on fill on ${ground}`, c("accent"), fill);
      check(`ink on a pressed tint on ${ground}`, c("ink"), mix(c("ink"), c(ground), pct("--cx-tint-strong")));
      check(`muted on a card in a group on ${ground}`, c("muted"), mix(c("ink"), fill, pct("--cx-fill")));
      for (const tone of ["ok", "warn", "bad"]) check(`${tone} badge in a table on ${ground}`, c(tone), mix(c(tone), fill, pct(`--cx-${tone}-wash`)));
    }
  }
});

test("a button is filled only when it's the main one, and a question takes its button's tone, but the menu does not", () => {
  const rule = (selector: string) => {
    const at = CANARY_STYLE.indexOf(selector + " {");
    assert.ok(at >= 0, `missing rule ${selector}`);
    return CANARY_STYLE.slice(at, CANARY_STYLE.indexOf("}", at));
  };
  assert.match(rule(".cx-rex :is(button, summary)"), /background: var\(--cx-tint\)/);
  assert.match(rule(".cx-rex :is(button.primary, details:where(:not(.cx-act-menu)):has(button.primary) > summary)"), /background: var\(--cx-accent\)/);
  assert.match(rule(".cx-rex :is(button.danger, details:where(:not(.cx-act-menu)):has(button.danger) > summary)"), /color: var\(--cx-bad\)/);
});

test("CANARY_STYLE defines semantic tokens, legacy aliases, block primitives, and responsive guards", () => {
  const requiredTokens = [
    "--cx-bg", "--cx-surface", "--cx-raised", "--cx-ink", "--cx-muted",
    "--cx-accent", "--cx-accent-ink", "--cx-accent-wash", "--cx-edge",
    "--cx-ok", "--cx-warn", "--cx-bad", "--cx-sans", "--cx-serif", "--cx-mono",
    "--cx-display", "--cx-pad", "--cx-gap", "--cx-row-py", "--cx-radius", "--cx-radius-sm",
    "--paper", "--side", "--sea", "--wash", "--mut", "--edge",
  ];
  for (const token of requiredTokens) {
    assert.match(CANARY_STYLE, new RegExp(`${token}\\s*:`), `missing token ${token}`);
  }

  const requiredClasses = [
    "cx-metrics", "cx-metric", "cx-bar", "cx-bar-track", "cx-bar-seg", "cx-bar-legend",
    "cx-table-wrap", "cx-table", "cx-col-secondary", "cx-num", "cx-props",
    "cx-columns", "cx-col-group", "cx-card", "cx-meta", "cx-section", "cx-actions",
    "cx-badge", "cx-empty", "cx-tone-ok", "cx-tone-warn", "cx-tone-bad", "cx-tone-accent",
  ];
  for (const cls of requiredClasses) {
    assert.match(CANARY_STYLE, new RegExp(`\\.${cls}(?![a-z0-9-])`), `missing class .${cls}`);
  }

  assert.match(CANARY_STYLE, /max-width:\s*1680px/);
  assert.match(CANARY_STYLE, /overflow-x:\s*clip/);
  assert.match(CANARY_STYLE, /overflow-wrap:\s*break-word/);
  assert.doesNotMatch(CANARY_STYLE, /overflow-wrap:\s*anywhere/);
  assert.match(CANARY_STYLE, /\.cx \.cx-bar-svg\s*\{/);
  assert.match(CANARY_STYLE, /\.cx \.cx-chart-svg\s*\{/);
  assert.match(CANARY_STYLE, /\.cx \.cx-skin-toggle\s*\{\s*display:\s*none;/);
  assert.match(CANARY_STYLE, /\.cx-repo-menu\s*\{/);
  assert.match(CANARY_STYLE, /\.cx \.cx-repo-list\s*\{/);
  assert.match(CANARY_STYLE, /\.cx-table thead th\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(CANARY_STYLE, /\.cx-nowrap\s*\{\s*white-space:\s*nowrap;\s*\}/);
  const rendered = String(renderBlocks([{
    kind: "table",
    columns: [
      { key: "id", label: "ID", priority: "primary" },
      { key: "title", label: "Title", priority: "primary" },
      { key: "due", label: "Due", priority: "secondary" },
    ],
    rows: [{ id: "1", cells: { id: "BUG-2", title: "Fix wrapping", due: "2026-12-26" } }],
  }], (c) => `/?q=${c}`, "packs tasks"));
  assert.match(rendered, /<td class="cx-nowrap">BUG-2<\/td>/);
  assert.match(rendered, /<td>Fix wrapping<\/td>/);
  assert.match(rendered, /<td class="cx-col-secondary cx-nowrap">2026-12-26<\/td>/);
  assert.match(CANARY_STYLE, /@media\(max-width:\s*760px\)/);
  assert.match(CANARY_STYLE, /@media\(max-height:\s*500px\)/);
  assert.doesNotMatch(STYLE, /--cx-/);
});

test("skin selector allows only editorial/workbench and falls back safely on hostile input", async () => {
  assert.equal(normalizeSkin(undefined), "editorial");
  assert.equal(normalizeSkin("editorial"), "editorial");
  assert.equal(normalizeSkin("workbench"), "workbench");
  assert.equal(normalizeSkin('"><script>alert(1)</script>'), "editorial");

  const views = catalog();
  const now = views.get("now")!;
  const defaultHtml = String(renderWorkspacePage(views, now, false));
  assert.match(defaultHtml, /data-skin="editorial"/);
  assert.doesNotMatch(defaultHtml, /skin=editorial/);

  const workbenchHtml = String(renderWorkspacePage(views, now, false, false, undefined, undefined, undefined, "workbench"));
  assert.match(workbenchHtml, /data-skin="workbench"/);
  assert.match(workbenchHtml, /skin=workbench/);

  const app = createWorkspaceApp((routes, input) => (routes.includes(input) ? input : undefined), "tok", views);
  const res = await app.request("http://localhost/?q=now&skin=%22%3E%3Cscript%3E", {
    headers: { Cookie: "dovre_canary=tok" },
  });
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /data-skin="editorial"/);
  assert.doesNotMatch(body, /<script>/);

  const wb = await app.request("http://localhost/?q=now&skin=workbench", {
    headers: { Cookie: "dovre_canary=tok" },
  });
  assert.equal(wb.status, 200);
  assert.match(await wb.text(), /data-skin="workbench"/);
});

test("beside its list a record asks its questions in the flow, where its own scrolling can't cut them off", () => {
  const rule = /\.cx-inspect \.cx-rex \.confirm-body \{([^}]*)\}/.exec(CANARY_STYLE);
  assert.match(rule?.[1] ?? "", /position: static/);
  assert.ok(rule!.index > CANARY_STYLE.indexOf(".cx-rex .confirm-body {"), "it comes after the floating one");
});
