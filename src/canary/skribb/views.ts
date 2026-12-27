/**
 * Multi-tab declarative block builders for the Skribb canary pack (#691).
 */
import type { Block, TabsBlock, Tone } from "../blocks.ts";
import { SKRIBB_TABS, safeOpsId, sanitizeOpsText, type SkribbArchetype, type SkribbSnapshot, type SkribbTab } from "./types.ts";

const ARCHETYPE_LABEL: Record<SkribbArchetype, string> = {
  "active-writer": "Active writer",
  "domain-only": "Domain only",
  trial: "Trial",
  dormant: "Dormant",
};

const ARCHETYPE_TONE: Record<SkribbArchetype, Tone> = {
  "active-writer": "ok",
  "domain-only": "accent",
  trial: "warn",
  dormant: "neutral",
};

function staleBlock(error?: string): Block[] {
  if (!error) return [];
  return [
    {
      kind: "properties",
      title: "Stale snapshot",
      fields: [{ label: "Last refresh", value: sanitizeOpsText(error, 200, "Refresh failed"), tone: "warn" }],
    },
  ];
}

export function skribbTabsBlock(snap: SkribbSnapshot, active: SkribbTab): TabsBlock {
  const attention = snap.startups.length + snap.jobs.filter((j) => j.state !== "ok").length + snap.checksFailing;
  return {
    kind: "tabs",
    title: "Skribb views",
    items: SKRIBB_TABS.map((t) => ({
      label: t.label,
      command: t.id === "overview" ? "packs skribb" : `packs skribb tab ${t.id}`,
      active: active === t.id,
      ...(t.id === "health" ? { count: attention, ...(attention > 0 ? { tone: "warn" as const } : {}) } : {}),
      ...(t.id === "accounts" ? { count: snap.accounts.length } : {}),
    })),
  };
}

function startupsTable(snap: SkribbSnapshot): Block {
  return {
    kind: "table",
    title: "Startups that stopped",
    columns: [
      { key: "domain", label: "Publication", priority: "primary" },
      { key: "step", label: "Step", priority: "primary" },
      { key: "tries", label: "Tries", align: "right", priority: "secondary" },
      { key: "error", label: "Error", priority: "secondary" },
    ],
    rows: snap.startups.map((s) => ({
      id: safeOpsId(s.id),
      command: `packs skribb show startup-${safeOpsId(s.id)}`,
      cells: {
        domain: sanitizeOpsText(s.domain, 80, s.id),
        step: sanitizeOpsText(s.step, 40, "setup"),
        tries: String(s.tries),
        error: sanitizeOpsText(s.error, 140, "Failed"),
      },
      tones: { step: "bad" },
    })),
    empty: "No stopped startups.",
  };
}

export function buildOverviewBlocks(snap: SkribbSnapshot, staleError?: string): Block[] {
  const badJobs = snap.jobs.filter((j) => j.state !== "ok").length;
  return [
    skribbTabsBlock(snap, "overview"),
    ...staleBlock(staleError),
    {
      kind: "metrics",
      title: "Platform pulse",
      items: [
        { label: "Unhandled startups", value: String(snap.startups.length), tone: snap.startups.length > 0 ? "bad" : "ok" },
        { label: "Jobs needing a look", value: String(badJobs), tone: badJobs > 0 ? "warn" : "ok" },
        { label: "Fleet error rate", value: `${snap.errorRatePct.toFixed(1)}%`, note: `${snap.requests24h} requests` },
        { label: "MRR", value: `${snap.mrrNok} NOK`, tone: snap.mrrDeltaPct >= 0 ? "ok" : "warn" },
      ],
    },
    ...(snap.requestTrend.labels.length > 0
      ? [{
          kind: "chart" as const,
          variant: "sparkline" as const,
          title: "Request volume",
          labels: snap.requestTrend.labels.map((l) => sanitizeOpsText(l, 20, "—")),
          series: [{ label: "Requests", values: snap.requestTrend.values, tone: "accent" as const }],
        }]
      : []),
    startupsTable(snap),
  ];
}

export function buildHealthBlocks(snap: SkribbSnapshot, staleError?: string): Block[] {
  const badJobs = snap.jobs.filter((j) => j.state !== "ok").length;
  return [
    skribbTabsBlock(snap, "health"),
    ...staleBlock(staleError),
    {
      kind: "metrics",
      title: "Health",
      items: [
        { label: "Unhandled startups", value: String(snap.startups.length), tone: snap.startups.length > 0 ? "bad" : "ok" },
        { label: "Jobs needing a look", value: String(badJobs), tone: badJobs > 0 ? "warn" : "ok" },
        { label: "Checks failing", value: `${snap.checksFailing}/${snap.checksTotal}`, tone: snap.checksFailing > 0 ? "warn" : "ok" },
      ],
    },
    startupsTable(snap),
    {
      kind: "table",
      title: "Jobs and queues",
      columns: [
        { key: "name", label: "Job", priority: "primary" },
        { key: "state", label: "State", priority: "primary" },
        { key: "lastOk", label: "Last ok", priority: "secondary" },
        { key: "note", label: "Note", priority: "secondary" },
      ],
      rows: snap.jobs.map((j) => ({
        id: safeOpsId(j.name),
        cells: {
          name: sanitizeOpsText(j.name, 60, "job"),
          state: j.state,
          lastOk: sanitizeOpsText(j.lastOk, 40, "—"),
          note: sanitizeOpsText(j.note, 100, ""),
        },
        tones: { state: j.state === "ok" ? "ok" : j.state === "late" ? "warn" : "bad" },
      })),
      empty: "No jobs reported.",
    },
  ];
}

export function buildAccountsBlocks(snap: SkribbSnapshot): Block[] {
  const count = (a: SkribbArchetype) => snap.accounts.filter((x) => x.archetype === a).length;
  return [
    skribbTabsBlock(snap, "accounts"),
    {
      kind: "metrics",
      title: "Accounts by archetype",
      items: [
        { label: "Total", value: String(snap.accounts.length) },
        { label: "Active writers", value: String(count("active-writer")), tone: "ok" },
        { label: "Domain only", value: String(count("domain-only")), tone: "accent" },
        { label: "Trial / dormant", value: String(count("trial") + count("dormant")), tone: "warn" },
      ],
    },
    {
      kind: "bar",
      title: "Archetype split",
      segments: (["active-writer", "domain-only", "trial", "dormant"] as const).map((a) => ({
        label: ARCHETYPE_LABEL[a],
        value: count(a),
        tone: ARCHETYPE_TONE[a],
      })),
    },
    {
      kind: "table",
      title: "Accounts",
      columns: [
        { key: "handle", label: "Account", priority: "primary" },
        { key: "archetype", label: "Archetype", priority: "primary" },
        { key: "status", label: "Status", priority: "primary" },
        { key: "plan", label: "Plan", priority: "secondary" },
        { key: "posts", label: "Posts", align: "right", priority: "secondary" },
      ],
      rows: snap.accounts.map((a) => ({
        id: safeOpsId(a.id),
        command: `packs skribb show acct-${safeOpsId(a.id)}`,
        cells: {
          handle: sanitizeOpsText(a.handle, 60, a.id),
          archetype: ARCHETYPE_LABEL[a.archetype],
          status: a.status,
          plan: a.plan,
          posts: String(a.posts),
        },
        tones: { archetype: ARCHETYPE_TONE[a.archetype], status: a.status === "active" ? "ok" : "warn" },
      })),
      empty: "No accounts reported.",
    },
  ];
}

export function buildRevenueBlocks(snap: SkribbSnapshot): Block[] {
  const paid = snap.accounts.filter((a) => a.plan === "paid").length;
  return [
    skribbTabsBlock(snap, "revenue"),
    {
      kind: "metrics",
      title: "Revenue",
      items: [
        { label: "MRR", value: `${snap.mrrNok} NOK`, tone: "ok" },
        { label: "MoM delta", value: `${snap.mrrDeltaPct >= 0 ? "+" : ""}${snap.mrrDeltaPct.toFixed(1)}%`, tone: snap.mrrDeltaPct >= 0 ? "ok" : "bad" },
        { label: "Paid accounts", value: String(paid) },
      ],
    },
    ...(snap.revenueMonths.labels.length > 0
      ? [{
          kind: "chart" as const,
          variant: "columns" as const,
          title: "Monthly MRR",
          labels: snap.revenueMonths.labels.map((l) => sanitizeOpsText(l, 20, "—")),
          series: [{ label: "MRR", values: snap.revenueMonths.values, tone: "ok" as const }],
          unit: "NOK",
        }]
      : []),
  ];
}

export function buildGrowthBlocks(snap: SkribbSnapshot): Block[] {
  const count = (a: SkribbArchetype) => snap.accounts.filter((x) => x.archetype === a).length;
  return [
    skribbTabsBlock(snap, "growth"),
    {
      kind: "metrics",
      title: "Growth",
      items: [
        { label: "Active writers", value: String(count("active-writer")), tone: "ok" },
        { label: "Domain only", value: String(count("domain-only")), tone: "accent" },
        { label: "Trial", value: String(count("trial")), tone: "warn" },
      ],
    },
    ...(snap.signups.labels.length > 0
      ? [{
          kind: "chart" as const,
          variant: "stacked" as const,
          title: "Signups by archetype",
          labels: snap.signups.labels.map((l) => sanitizeOpsText(l, 20, "—")),
          series: [
            { label: "Active writers", values: snap.signups.activeWriters, tone: "ok" as const },
            { label: "Domain only", values: snap.signups.domainOnly, tone: "accent" as const },
            { label: "Trial", values: snap.signups.trials, tone: "warn" as const },
          ],
        }]
      : []),
  ];
}
