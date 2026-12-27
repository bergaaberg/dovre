import type { Block, MetricItem, TableRow } from "../blocks.ts";
import type { Row, View } from "../pack.ts";
import { classifyDueBucket, isSameLocalDay, isWithinRolling24h, localDayKey } from "./calendar.ts";
import {
  ATTENTION_LABEL,
  ATTENTION_RANK,
  ATTENTION_TONE,
  type ActivityItem,
  type AgendaItem,
  type AttentionItem,
  type PackContribution,
  type ProjectionOptions,
} from "./types.ts";

function normViewer(v: string | undefined): string | undefined {
  return v?.trim().toLowerCase() || undefined;
}

function visibleTo(itemViewer: string | undefined, activeViewer: string | undefined): boolean {
  const owner = normViewer(itemViewer);
  if (owner === undefined) return true;
  const viewer = normViewer(activeViewer);
  return viewer !== undefined && owner === viewer;
}

function compareAttention(a: AttentionItem, b: AttentionItem): number {
  const rankDiff = ATTENTION_RANK[a.kind] - ATTENTION_RANK[b.kind];
  if (rankDiff !== 0) return rankDiff;
  const prioDiff = (a.priority ?? 100) - (b.priority ?? 100);
  if (prioDiff !== 0) return prioDiff;
  if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
  return a.id.localeCompare(b.id);
}

function dedupeBy<T extends { id: string; dedupeKey?: string }>(
  items: readonly T[],
  compare: (a: T, b: T) => number,
): T[] {
  const best = new Map<string, T>();
  for (const item of items) {
    const key = item.dedupeKey ?? item.id;
    const prev = best.get(key);
    if (!prev || compare(item, prev) < 0) best.set(key, item);
  }
  return [...best.values()].sort(compare);
}

function attentionRows(items: readonly AttentionItem[]): Row[] {
  return items.map((item) => ({
    title: item.title,
    note: item.note ?? item.label ?? ATTENTION_LABEL[item.kind],
    ...(item.command ? { command: item.command } : {}),
    ...(item.icon ? { icon: item.icon } : {}),
  }));
}

function tableRows<T extends { id: string; title: string; note?: string; command?: string }>(
  items: readonly T[],
  statusOf: (item: T) => string,
  toneOf?: (item: T) => TableRow["tones"],
): TableRow[] {
  return items.map((item) => ({
    id: item.id,
    ...(item.command ? { command: item.command } : {}),
    cells: {
      title: item.title,
      status: statusOf(item),
      note: item.note ?? "",
    },
    ...(toneOf ? { tones: toneOf(item) } : {}),
    summary: item.note ? `${item.title} · ${item.note}` : item.title,
  }));
}

/**
 * Project pack contributions into deterministic `now`, `today`, and `needs` views.
 * Populates both legacy `sections` and `#639` `blocks` so Workspace, Terminal,
 * CLI, and JSON share the exact same underlying projection.
 */
export function projectHomeViews(
  contributions: readonly PackContribution[],
  opts: ProjectionOptions,
): { now: View; today: View; needs: View } {
  const nowLimit = Math.max(1, opts.nowLimit ?? 5);
  const scoped = contributions.filter((c) => visibleTo(c.viewer, opts.viewer));
  const staleNames = scoped.filter((c) => c.stale).map((c) => c.packName ?? c.packId);
  const staleSummary = staleNames.length > 0 ? `Stale: ${staleNames.join(", ")}` : "";

  const rawAttention = scoped.flatMap((c) => c.attention ?? []);
  const rawAgenda = scoped.flatMap((c) => c.agenda ?? []);
  const rawActivity = scoped.flatMap((c) => c.activity ?? []);

  const ranker = opts.engine && typeof opts.engine.rank === "function" ? opts.engine : undefined;
  const attention = ranker
    ? ranker.rank(
        rawAttention.map((item) => ({
          id: item.id,
          kind: item.kind,
          priority: item.priority,
          timestamp: item.timestamp,
          dedupeKey: item.dedupeKey,
          viewer: item.viewer,
        })),
        { group: "attention", viewer: opts.viewer },
      ).map((r) => rawAttention[r.index])
    : dedupeBy(rawAttention.filter((item) => visibleTo(item.viewer, opts.viewer)), compareAttention);
  const reviews = attention.filter((item) => item.kind === "review_requested");
  const active = attention.filter((item) => item.kind === "active_work");
  const urgent = attention.filter((item) => item.kind !== "active_work");

  const agenda = ranker
    ? ranker.rank(
        rawAgenda.map((item) => ({
          id: item.id,
          timestamp: item.dueAt ?? 0,
          dedupeKey: item.dedupeKey,
          viewer: item.viewer,
        })),
        { group: "agenda", viewer: opts.viewer },
      ).map((r) => rawAgenda[r.index])
    : dedupeBy<AgendaItem>(
        rawAgenda.filter((item) => visibleTo(item.viewer, opts.viewer)),
        (a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.id.localeCompare(b.id),
      );
  const dueToday = agenda.filter((item) => {
    if (item.completedAt !== undefined) return false;
    const bucket = classifyDueBucket(item.dueAt, opts.now, opts.timeZone);
    return bucket === "overdue" || bucket === "today";
  });
  const completedToday = agenda.filter(
    (item) => item.completedAt !== undefined && isSameLocalDay(item.completedAt, opts.now, opts.timeZone),
  );

  const activity = ranker
    ? ranker.rank(
        rawActivity.map((item) => ({
          id: item.id,
          timestamp: item.timestamp,
          dedupeKey: item.dedupeKey,
          viewer: item.viewer,
        })),
        { group: "activity", viewer: opts.viewer },
      ).map((r) => rawActivity[r.index])
    : dedupeBy<ActivityItem>(
        rawActivity.filter((item) => visibleTo(item.viewer, opts.viewer)),
        (a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id),
      );
  const recent24h = activity.filter((item) => isWithinRolling24h(item.timestamp, opts.now));

  const nowUrgent = urgent.slice(0, nowLimit);
  const urgentRows = attentionRows(nowUrgent);
  if (urgent.length > nowLimit) {
    urgentRows.push({ title: `See all ${urgent.length} items →`, note: "", command: "needs" });
  }

  const nowMetrics: MetricItem[] = [
    { label: "Needs attention", value: String(urgent.length), tone: urgent.length > 0 ? "warn" : "ok", command: "needs" },
    { label: "Active", value: String(active.length), tone: active.length > 0 ? "accent" : "neutral" },
    { label: "Last 24h", value: String(recent24h.length), command: "today" },
  ];
  const nowBlocks: Block[] = [
    { kind: "metrics", title: "Right now", items: nowMetrics },
    {
      kind: "table",
      title: "Needs attention",
      columns: [
        { key: "title", label: "Item", priority: "primary" },
        { key: "status", label: "Status", priority: "primary" },
        { key: "note", label: "Context", priority: "secondary" },
      ],
      rows: tableRows(nowUrgent, (i) => i.label ?? ATTENTION_LABEL[i.kind], (i) => ({ status: ATTENTION_TONE[i.kind] })),
      empty: staleSummary ? `Nothing urgent yet. ${staleSummary}.` : "Nothing waiting for you right now.",
    },
    ...(active.length > 0
      ? [{
          kind: "table" as const,
          title: "In motion",
          columns: [
            { key: "title", label: "Work", priority: "primary" as const },
            { key: "status", label: "State", priority: "secondary" as const },
            { key: "note", label: "Context", priority: "secondary" as const },
          ],
          rows: tableRows(active, () => "Active", () => ({ status: "ok" })),
        }]
      : []),
    ...(dueToday.length > 0
      ? [{
          kind: "table" as const,
          title: "Up next",
          columns: [
            { key: "title", label: "Item", priority: "primary" as const },
            { key: "status", label: "Due", priority: "primary" as const },
            { key: "note", label: "Context", priority: "secondary" as const },
          ],
          rows: tableRows(
            dueToday.slice(0, 5),
            (i) => (classifyDueBucket(i.dueAt, opts.now, opts.timeZone) === "overdue" ? "Overdue" : "Today"),
            (i) => ({ status: classifyDueBucket(i.dueAt, opts.now, opts.timeZone) === "overdue" ? "bad" : "accent" }),
          ),
        }]
      : []),
    ...(recent24h.length > 0
      ? [{
          kind: "table" as const,
          title: "Recent activity",
          columns: [
            { key: "title", label: "Activity", priority: "primary" as const },
            { key: "status", label: "Window", priority: "secondary" as const },
            { key: "note", label: "Context", priority: "secondary" as const },
          ],
          rows: tableRows(recent24h.slice(0, 5), () => "24h"),
        }]
      : []),
  ];

  const todayDay = localDayKey(opts.now, opts.timeZone);
  const todayBlocks: Block[] = [
    {
      kind: "metrics",
      title: `Today (${todayDay})`,
      items: [
        { label: "Planned", value: String(dueToday.length), tone: dueToday.length > 0 ? "accent" : "neutral" },
        { label: "Reviews", value: String(reviews.length), tone: reviews.length > 0 ? "warn" : "neutral" },
        { label: "Completed today", value: String(completedToday.length), tone: completedToday.length > 0 ? "ok" : "neutral" },
        { label: "Last 24h", value: String(recent24h.length) },
      ],
    },
    {
      kind: "table",
      title: "Plan for today",
      columns: [
        { key: "title", label: "Item", priority: "primary" },
        { key: "status", label: "Due", priority: "primary" },
        { key: "note", label: "Context", priority: "secondary" },
      ],
      rows: tableRows(
        dueToday,
        (i) => (classifyDueBucket(i.dueAt, opts.now, opts.timeZone) === "overdue" ? "Overdue" : "Today"),
        (i) => ({ status: classifyDueBucket(i.dueAt, opts.now, opts.timeZone) === "overdue" ? "bad" : "accent" }),
      ),
      empty: scoped.length === 0 ? "No pack providers connected." : "Nothing scheduled for today.",
    },
    {
      kind: "table",
      title: "Completed today",
      columns: [
        { key: "title", label: "Item", priority: "primary" },
        { key: "status", label: "State", priority: "secondary" },
        { key: "note", label: "Context", priority: "secondary" },
      ],
      rows: tableRows(completedToday, () => "Done", () => ({ status: "ok" })),
      empty: "No items completed yet today.",
    },
    {
      kind: "table",
      title: "Last 24 hours",
      columns: [
        { key: "title", label: "Activity", priority: "primary" },
        { key: "status", label: "Window", priority: "secondary" },
        { key: "note", label: "Context", priority: "secondary" },
      ],
      rows: tableRows(recent24h, () => "24h"),
      empty: "No activity in the last 24 hours.",
    },
  ];

  const needs: View = {
    command: "needs",
    title: "Waiting for you",
    summary: urgent.length === 0 ? "All clear" : `${urgent.length} item${urgent.length === 1 ? "" : "s"} in priority order`,
    layout: "list",
    sections: [{ title: "Requests", rows: attentionRows(urgent) }],
    blocks: [nowBlocks[1]],
  };

  const now: View = {
    command: "now",
    title: "Right now",
    summary: [`${urgent.length} waiting`, `${active.length} active`, staleSummary].filter(Boolean).join(" · "),
    layout: "overview",
    sections: [
      { title: "Waiting for you", rows: urgentRows },
      { title: "In motion", rows: attentionRows(active) },
      { title: "Recent activity", rows: recent24h.slice(0, 5).map((e) => ({ title: e.title, note: e.note ?? "", ...(e.command ? { command: e.command } : {}) })) },
      { title: "Up next", rows: dueToday.slice(0, 3).map((e) => ({ title: e.title, note: e.note ?? "", ...(e.command ? { command: e.command } : {}) })) },
    ],
    blocks: nowBlocks,
  };

  const today: View = {
    command: "today",
    title: "Today",
    summary: [`${dueToday.length} planned`, `${completedToday.length} done`, staleSummary].filter(Boolean).join(" · "),
    layout: "overview",
    sections: [
      { title: "Your plan", rows: dueToday.map((e) => ({ title: e.title, note: e.note ?? "", ...(e.command ? { command: e.command } : {}) })) },
      { title: "Review requested", rows: attentionRows(reviews) },
      { title: "Completed today", rows: completedToday.map((e) => ({ title: e.title, note: e.note ?? "", ...(e.command ? { command: e.command } : {}) })) },
      { title: "Last 24 hours", rows: recent24h.map((e) => ({ title: e.title, note: e.note ?? "", ...(e.command ? { command: e.command } : {}) })) },
    ],
    blocks: todayBlocks,
  };

  return { now, today, needs };
}
