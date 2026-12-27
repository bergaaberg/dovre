/**
 * System status & source freshness view (`status`) for the canary host (#704).
 */
import type { ActionDescriptor, Block, TableRow, Tone } from "../blocks.ts";
import type { View } from "../pack.ts";
import type { SourceState, SourceStatus } from "../snapshot.ts";

export function formatRelativeAge(updatedAt: number | null, now: number): string {
  if (updatedAt === null || !Number.isFinite(updatedAt)) return "never";
  const diffSec = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (diffSec < 45) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function classify(state: SourceState): "healthy" | "stale" | "error" | "offline" {
  if (state === "ok" || state === "empty") return "healthy";
  if (state === "stale") return "stale";
  if (state === "error") return "error";
  return "offline";
}

const STATE_TONE: Record<"healthy" | "stale" | "error" | "offline", Tone> = {
  healthy: "ok",
  stale: "warn",
  error: "bad",
  offline: "neutral",
};

const STATE_LABEL: Record<"healthy" | "stale" | "error" | "offline", string> = {
  healthy: "Healthy",
  stale: "Stale",
  error: "Error",
  offline: "Offline",
};

export function statusView(
  statuses: Record<string, SourceStatus>,
  opts: { now: number; refreshEnabled?: boolean },
): View {
  const list = Object.values(statuses);
  let healthy = 0;
  let stale = 0;
  let errors = 0;
  let offline = 0;

  const rows: TableRow[] = list.map((s) => {
    const bucket = classify(s.state);
    if (bucket === "healthy") healthy += 1;
    else if (bucket === "stale") stale += 1;
    else if (bucket === "error") errors += 1;
    else offline += 1;
    const detail = s.error ? s.error.slice(0, 140) : s.state === "empty" ? "No items" : s.state === "offline" ? "Not configured" : "OK";
    return {
      id: s.id,
      cells: {
        source: s.label,
        state: STATE_LABEL[bucket],
        updated: formatRelativeAge(s.updatedAt, opts.now),
        detail,
      },
      tones: { state: STATE_TONE[bucket] },
      summary: `${s.label}: ${STATE_LABEL[bucket]} · ${detail}`,
    };
  });

  const parts: string[] = [];
  if (errors > 0) parts.push(`${errors} error${errors === 1 ? "" : "s"}`);
  if (stale > 0) parts.push(`${stale} stale`);
  if (healthy > 0) parts.push(`${healthy} healthy`);
  if (offline > 0) parts.push(`${offline} offline`);
  const summary = errors === 0 && stale === 0 && offline === 0 && healthy > 0
    ? `All ${healthy} sources healthy`
    : parts.join(" · ") || "No sources configured";

  const blocks: Block[] = [
    {
      kind: "metrics",
      title: "Sources",
      items: [
        { label: "Healthy", value: String(healthy), tone: healthy > 0 ? "ok" : "neutral" },
        { label: "Stale", value: String(stale), tone: stale > 0 ? "warn" : "neutral" },
        { label: "Errors", value: String(errors), tone: errors > 0 ? "bad" : "neutral" },
        { label: "Offline", value: String(offline), tone: "neutral" },
      ],
    },
    {
      kind: "table",
      title: "Source health",
      columns: [
        { key: "source", label: "Source", priority: "primary" },
        { key: "state", label: "State", priority: "primary" },
        { key: "updated", label: "Updated", priority: "secondary" },
        { key: "detail", label: "Detail", priority: "secondary" },
      ],
      rows,
      empty: "No sources registered.",
    },
  ];

  const actions: ActionDescriptor[] = opts.refreshEnabled
    ? [{
        id: "refresh-all",
        op: "system.refresh",
        label: "Refresh all sources",
        question: "Refresh all workspace sources now?",
        writeKind: "system.refresh",
        version: "status",
        tone: "accent",
      }]
    : [];

  return {
    command: "status",
    title: "System status",
    summary,
    layout: "list",
    sections: [{ title: "Sources", rows: rows.map((r) => ({ title: r.cells.source, note: `${r.cells.state} · ${r.cells.updated}` })) }],
    blocks,
    ...(actions.length > 0 ? { actions } : {}),
  };
}
