import type { Block, BlockSection, LeafBlock, TableColumn, TableRow } from "./types.ts";

function rowText(col: TableColumn[], row: TableRow): string {
  if (row.summary) return row.summary;
  const primary = col.filter((c) => c.priority !== "secondary");
  const chosen = primary.length > 0 ? primary : col;
  return chosen
    .map((c) => row.cells[c.key])
    .filter((v): v is string => !!v)
    .join(" · ");
}

function leafToText(block: LeafBlock, out: string[]): void {
  switch (block.kind) {
    case "metrics":
      if (block.title) out.push(block.title.toUpperCase());
      for (const item of block.items) {
        out.push(`  ${item.label}: ${item.value}${item.note ? ` (${item.note})` : ""}`);
        if (item.command) out.push(`    → ${item.command}`);
      }
      return;
    case "bar": {
      if (block.title) out.push(block.title.toUpperCase());
      const total = block.segments.reduce((s, seg) => s + seg.value, 0);
      for (const seg of block.segments) {
        const pct = total > 0 ? ` (${Math.round((seg.value / total) * 100)}%)` : "";
        out.push(`  ${seg.label}: ${seg.value}${pct}`);
        if (seg.command) out.push(`    → ${seg.command}`);
      }
      return;
    }
    case "chart": {
      if (block.title) out.push(block.title.toUpperCase());
      const unit = block.unit ? ` ${block.unit}` : "";
      for (const s of block.series) {
        const latest = s.values[s.values.length - 1] ?? 0;
        const min = Math.min(...s.values);
        const max = Math.max(...s.values);
        out.push(`  ${s.label}: latest ${latest}${unit} (min ${min}, max ${max})`);
      }
      return;
    }
    case "table":
      if (block.title) out.push(block.title.toUpperCase());
      if (block.rows.length === 0) {
        out.push(`  ${block.empty ?? "No items."}`);
        return;
      }
      for (const row of block.rows) {
        out.push(`  ${rowText(block.columns, row)}`);
        if (row.command) out.push(`    → ${row.command}`);
      }
      return;
    case "properties":
      if (block.title) out.push(block.title.toUpperCase());
      for (const f of block.fields) {
        out.push(`  ${f.label}: ${f.value}`);
        if (f.command ?? f.url) out.push(`    → ${f.command ?? f.url}`);
      }
      return;
    case "columns":
      if (block.title) out.push(block.title.toUpperCase());
      for (const group of block.columns) {
        out.push(`  ${group.title} (${group.items.length})`);
        if (group.items.length === 0) {
          out.push(`    ${group.empty ?? "Empty"}`);
          continue;
        }
        for (const item of group.items) {
          const tail = [item.note, ...(item.meta ?? [])].filter(Boolean).join(" · ");
          out.push(`    ${item.title}${tail ? ` · ${tail}` : ""}`);
          if (item.command) out.push(`      → ${item.command}`);
        }
      }
      return;
    case "stream":
      if (block.title) out.push(`${block.title.toUpperCase()}${block.status ? ` (${block.status})` : ""}`);
      if (block.entries.length === 0) {
        out.push(`  ${block.empty ?? "No output yet."}`);
        return;
      }
      for (const entry of block.entries) {
        const who = entry.label ?? entry.role;
        out.push(`  [${who}] ${entry.text.replace(/\s+/g, " ").trim()}`);
      }
      return;
    case "tabs":
      if (block.title) out.push(block.title.toUpperCase());
      out.push(`  ${block.items.map((t) => `${t.active ? "*" : ""}${t.label}${t.count !== undefined ? ` (${t.count})` : ""}`).join(" | ")}`);
      return;
    case "surface":
      out.push(`${(block.title ?? block.mount).toUpperCase()} [${block.mount}]`);
      for (const line of block.fallback.split(/\r?\n/)) out.push(`  ${line}`);
      return;
  }
}

/** Deterministic reading-order text representation for compact screens, Terminal, and CLI. */
export function blocksToText(blocks: readonly Block[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    if (out.length > 0) out.push("");
    if (block.kind === "section") {
      out.push(block.title.toUpperCase());
      if (block.note) out.push(`  ${block.note}`);
      for (const child of block.blocks) leafToText(child, out);
    } else {
      leafToText(block, out);
    }
  }
  return out;
}

function leafToSections(block: LeafBlock): BlockSection[] {
  switch (block.kind) {
    case "metrics":
      return [{
        title: block.title ?? "Metrics",
        rows: block.items.map((item) => ({
          title: `${item.label}: ${item.value}`,
          note: item.note ?? "",
          ...(item.command ? { command: item.command } : {}),
        })),
      }];
    case "bar": {
      const total = block.segments.reduce((s, seg) => s + seg.value, 0);
      return [{
        title: block.title ?? "Distribution",
        rows: block.segments.map((seg) => ({
          title: seg.label,
          note: total > 0 ? `${seg.value} (${Math.round((seg.value / total) * 100)}%)` : String(seg.value),
          ...(seg.command ? { command: seg.command } : {}),
        })),
      }];
    }
    case "chart": {
      const unit = block.unit ? ` ${block.unit}` : "";
      return [{
        title: block.title ?? "Chart",
        rows: block.series.map((s) => ({
          title: s.label,
          note: `latest ${s.values[s.values.length - 1] ?? 0}${unit} (min ${Math.min(...s.values)}, max ${Math.max(...s.values)})`,
        })),
      }];
    }
    case "table":
      return [{
        title: block.title ?? "Items",
        rows: block.rows.length > 0
          ? block.rows.map((row) => {
              const primary = block.columns.find((c) => c.priority !== "secondary") ?? block.columns[0];
              const secondary = block.columns.filter((c) => c !== primary);
              return {
                title: row.cells[primary.key] || row.id,
                note: row.summary ?? secondary.map((c) => row.cells[c.key]).filter(Boolean).join(" · "),
                ...(row.command ? { command: row.command } : {}),
              };
            })
          : [{ title: block.empty ?? "No items.", note: "" }],
      }];
    case "properties":
      return [{
        title: block.title ?? "Details",
        rows: block.fields.map((f) => ({
          title: f.label,
          note: f.value,
          ...(f.command ? { command: f.command } : {}),
        })),
      }];
    case "columns":
      return block.columns.map((group) => ({
        title: group.title,
        rows: group.items.length > 0
          ? group.items.map((item) => ({
              title: item.title,
              note: [item.note, ...(item.meta ?? [])].filter(Boolean).join(" · "),
              ...(item.command ? { command: item.command } : {}),
            }))
          : [{ title: group.empty ?? "Empty", note: "" }],
      }));
    case "stream":
      return [{
        title: block.title ?? "Stream",
        rows: block.entries.length > 0
          ? block.entries.map((entry) => ({
              title: entry.label ?? entry.role,
              note: entry.text.replace(/\s+/g, " ").trim(),
            }))
          : [{ title: block.empty ?? "No output yet.", note: "" }],
      }];
    case "tabs":
      return [{
        title: block.title ?? "Views",
        rows: block.items.map((t) => ({
          title: t.label,
          note: t.count !== undefined ? String(t.count) : "",
          command: t.command,
        })),
      }];
    case "surface": {
      const firstLine = block.fallback.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? block.mount;
      return [{
        title: block.title ?? block.mount,
        rows: [{ title: firstLine.slice(0, 120), note: block.mount }],
      }];
    }
  }
}

/** Fallback projection into legacy Section[] so existing renderers stay compatible before #644. */
export function blocksToSections(blocks: readonly Block[]): BlockSection[] {
  return blocks.flatMap((block) =>
    block.kind === "section"
      ? block.blocks.flatMap((child) => leafToSections(child))
      : leafToSections(block),
  );
}
