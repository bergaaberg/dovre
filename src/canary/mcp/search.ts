/**
 * Viewer-scoped cross-pack search over a canary `Workspace` (#685).
 * Automatically honors viewer privacy because `views` contains only visible records.
 */
import type { Block, LeafBlock } from "../blocks.ts";
import type { View, Workspace } from "../pack.ts";
import type { CommandEngine, SearchDoc } from "../resolve.ts";
import type { WorkspaceSearchHit } from "./types.ts";

function pushLeafTexts(block: LeafBlock, out: string[]): void {
  switch (block.kind) {
    case "table":
      for (const row of block.rows) out.push(row.summary ?? Object.values(row.cells).join(" "));
      return;
    case "columns":
      for (const col of block.columns) {
        for (const item of col.items) out.push(`${item.title} ${item.note ?? ""}`);
      }
      return;
    case "properties":
      for (const f of block.fields) out.push(`${f.label}: ${f.value}`);
      return;
    case "stream":
      for (const e of block.entries) out.push(`${e.label ?? e.role}: ${e.text}`);
      return;
    case "metrics":
      for (const m of block.items) out.push(`${m.label}: ${m.value}`);
      return;
    case "tabs":
      for (const t of block.items) out.push(t.label);
      return;
    case "surface":
      out.push(`${block.title ?? ""} ${block.fallback.slice(0, 500)}`.trim());
      return;
    case "bar":
    case "chart":
      return;
  }
}

function collectBlockSnippets(blocks: readonly Block[] | undefined): string[] {
  if (!blocks?.length) return [];
  const out: string[] = [];
  for (const b of blocks) {
    if (b.kind === "section") {
      for (const child of b.blocks) pushLeafTexts(child, out);
    } else {
      pushLeafTexts(b, out);
    }
  }
  return out;
}

function scoreView(view: View, terms: readonly string[]): { score: number; snippet: string } | undefined {
  const titleLower = view.title.toLowerCase();
  const summaryLower = view.summary.toLowerCase();
  const rowTexts = view.sections.flatMap((s) => s.rows.map((r) => `${r.title} ${r.note}`.trim()));
  const blockTexts = collectBlockSnippets(view.blocks);
  const pool = [view.summary, ...rowTexts, ...blockTexts].filter(Boolean);
  const combined = `${titleLower} ${summaryLower} ${pool.join(" ").toLowerCase()}`;

  if (!terms.every((t) => combined.includes(t))) return undefined;

  let score = 0;
  for (const t of terms) {
    if (titleLower.includes(t)) score += 10;
    else if (summaryLower.includes(t)) score += 4;
    else score += 1;
  }
  if (view.layout === "detail") score += 2;
  const matched = pool.find((line) => terms.some((t) => line.toLowerCase().includes(t))) ?? view.summary;
  return { score, snippet: matched.slice(0, 180) };
}

export function searchWorkspace(
  views: Workspace,
  rawQuery: string,
  limit = 20,
  engine?: CommandEngine,
): WorkspaceSearchHit[] {
  const cap = Math.min(50, Math.max(1, Math.floor(limit)));
  if (engine && typeof engine.search === "function") {
    const seen = new Set<string>();
    const docs: SearchDoc[] = [];
    const docViews: View[] = [];
    for (const view of views.values()) {
      if (view.command === "help" || view.command === "packs" || seen.has(view.command)) continue;
      seen.add(view.command);
      const rowTexts = view.sections.flatMap((s) => s.rows.map((r) => `${r.title} ${r.note}`.trim()));
      const blockTexts = collectBlockSnippets(view.blocks);
      docs.push({
        pack: view.pack,
        layout: view.layout,
        command: view.command,
        title: view.title,
        summary: view.summary,
        snippets: [...rowTexts, ...blockTexts].filter(Boolean),
      });
      docViews.push(view);
    }
    return engine.search(docs, rawQuery, cap).flatMap((hit) => {
      const view = docViews[hit.index];
      if (!view) return [];
      return [{
        ...(view.pack ? { pack: view.pack } : {}),
        command: view.command,
        title: view.title,
        snippet: hit.snippet,
        score: hit.score,
      }];
    });
  }

  const terms = rawQuery
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  if (terms.length === 0) return [];
  const hits = new Map<string, WorkspaceSearchHit>();

  for (const view of views.values()) {
    if (view.command === "help" || view.command === "packs") continue;
    const scored = scoreView(view, terms);
    if (!scored) continue;
    const existing = hits.get(view.command);
    if (!existing || scored.score > existing.score) {
      hits.set(view.command, {
        ...(view.pack ? { pack: view.pack } : {}),
        command: view.command,
        title: view.title,
        snippet: scored.snippet,
        score: scored.score,
      });
    }
  }

  return [...hits.values()]
    .sort((a, b) => b.score - a.score || a.command.localeCompare(b.command))
    .slice(0, cap);
}
