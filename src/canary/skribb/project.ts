/**
 * Hosted-only canary projection for the Skribb ops pack (#691).
 */
import type { ActionDescriptor, Block } from "../blocks.ts";
import { hostedOnlyPack, settingsFields, type RuntimeKind, type ServiceEnvelope } from "../hosted.ts";
import type { CanaryPack, Entry, View } from "../pack.ts";
import type { AttentionItem, PackContribution } from "../projections.ts";
import {
  SKRIBB_DEFAULT_CLICKS,
  SKRIBB_OPERATIONS,
  SKRIBB_SETTINGS,
  SKRIBB_WRITE_KINDS,
  safeOpsId,
  sanitizeOpsText,
  type SkribbAccount,
  type SkribbSnapshot,
  type SkribbStartupFailure,
  type SkribbTab,
} from "./types.ts";
import {
  buildAccountsBlocks,
  buildGrowthBlocks,
  buildHealthBlocks,
  buildOverviewBlocks,
  buildRevenueBlocks,
} from "./views.ts";

export type SkribbProjectionInput = {
  runtime: RuntimeKind;
  envelope: ServiceEnvelope<SkribbSnapshot>;
  env?: Record<string, string | undefined>;
  shortcut?: string;
  now?: number;
};

function tabBlocks(snap: SkribbSnapshot, tab: SkribbTab, staleError?: string): Block[] {
  switch (tab) {
    case "health":
      return buildHealthBlocks(snap, staleError);
    case "accounts":
      return buildAccountsBlocks(snap);
    case "revenue":
      return buildRevenueBlocks(snap);
    case "growth":
      return buildGrowthBlocks(snap);
    default:
      return buildOverviewBlocks(snap, staleError);
  }
}

function startupEntry(s: SkribbStartupFailure): Entry {
  const sid = safeOpsId(s.id);
  const domain = sanitizeOpsText(s.domain, 80, s.id);
  const action: ActionDescriptor = {
    id: `retry-${sid}`,
    op: SKRIBB_WRITE_KINDS.retryStartup,
    label: "Retry startup",
    question: `Retry setup for ${domain}?`,
    writeKind: SKRIBB_WRITE_KINDS.retryStartup,
    version: `${s.tries}:${s.at}`,
    tone: "warn",
  };
  return {
    id: `startup-${sid}`,
    title: domain,
    note: `Stopped at ${sanitizeOpsText(s.step, 40, "setup")} (${s.tries} tries)`,
    detail: sanitizeOpsText(s.error, 200, "Startup failed"),
    detailNote: sanitizeOpsText(s.at, 40, ""),
    group: "Startups",
    properties: [
      { label: "Step", value: sanitizeOpsText(s.step, 40, "setup"), tone: "bad", mono: true },
      { label: "Tries", value: String(s.tries) },
      { label: "At", value: sanitizeOpsText(s.at, 40, "—"), mono: true },
    ],
    actions: [action],
  };
}

function accountEntry(a: SkribbAccount): Entry {
  const aid = safeOpsId(a.id);
  const handle = sanitizeOpsText(a.handle, 60, a.id);
  const nextStatus = a.status === "active" ? "paused" : "active";
  const toggleAction: ActionDescriptor = {
    id: `toggle-${aid}`,
    op: SKRIBB_WRITE_KINDS.toggleAccount,
    label: nextStatus === "paused" ? "Pause account" : "Resume account",
    question: `${nextStatus === "paused" ? "Pause" : "Resume"} account ${handle}?`,
    writeKind: SKRIBB_WRITE_KINDS.toggleAccount,
    version: `${a.status}:${a.updatedAt}`,
    tone: nextStatus === "paused" ? "bad" : "ok",
    fields: [
      { name: "status", label: "Next status", kind: "select", defaultValue: nextStatus, options: [{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }] },
      { name: "reason", label: "Reason", kind: "text", placeholder: "Optional audit note" },
    ],
  };
  const inviteAction: ActionDescriptor = {
    id: `invite-${aid}`,
    op: SKRIBB_WRITE_KINDS.resendInvite,
    label: "Resend invite",
    question: `Send a fresh login invite to ${handle}?`,
    writeKind: SKRIBB_WRITE_KINDS.resendInvite,
    version: `${a.status}:${a.updatedAt}`,
    tone: "accent",
  };
  return {
    id: `acct-${aid}`,
    title: handle,
    note: `${a.archetype} · ${a.status} · ${a.plan}`,
    detail: sanitizeOpsText(a.email, 120, "—"),
    detailNote: a.domain ? sanitizeOpsText(a.domain, 80, "") : undefined,
    group: "Accounts",
    properties: [
      { label: "Archetype", value: a.archetype, tone: a.archetype === "active-writer" ? "ok" : "accent" },
      { label: "Status", value: a.status, tone: a.status === "active" ? "ok" : "warn" },
      { label: "Plan", value: a.plan },
      { label: "Posts", value: String(a.posts) },
      ...(a.domain ? [{ label: "Domain", value: sanitizeOpsText(a.domain, 80, ""), mono: true }] : []),
    ],
    actions: [toggleAction, inviteAction],
  };
}

export function skribbContributions(input: SkribbProjectionInput): PackContribution {
  const { runtime, envelope } = input;
  const now = input.now ?? Date.now();
  if (runtime !== "hosted" || envelope.state === "offline") {
    return { packId: "skribb", packName: "Skribb" };
  }
  if (envelope.state === "error") {
    return { packId: "skribb", packName: "Skribb", stale: true, staleNote: sanitizeOpsText(envelope.error, 160, "Error") };
  }

  const snap = envelope.data;
  const attention: AttentionItem[] = [];
  for (const s of snap.startups) {
    const sid = safeOpsId(s.id);
    attention.push({
      id: `skribb-startup-${sid}`,
      dedupeKey: `skribb:startup:${sid}`,
      kind: "failed_checks",
      title: `${sanitizeOpsText(s.domain, 80, s.id)} startup stopped`,
      note: sanitizeOpsText(s.step, 40, "setup"),
      timestamp: now,
      command: `packs skribb show startup-${sid}`,
      icon: "alert",
    });
  }
  for (const j of snap.jobs.filter((x) => x.state !== "ok")) {
    const jid = safeOpsId(j.name);
    attention.push({
      id: `skribb-job-${jid}`,
      dedupeKey: `skribb:job:${jid}`,
      kind: "failed_checks",
      title: `Skribb job ${sanitizeOpsText(j.name, 60, "job")} ${j.state}`,
      note: sanitizeOpsText(j.note, 80, j.lastOk),
      timestamp: now,
      command: "packs skribb tab health",
      icon: "alert",
    });
  }
  if (snap.checksFailing > 0) {
    attention.push({
      id: "skribb-checks",
      dedupeKey: "skribb:checks",
      kind: "pending_decision",
      title: `Skribb: ${snap.checksFailing} checks need a look`,
      note: `${snap.checksFailing} of ${snap.checksTotal}`,
      timestamp: now,
      command: "packs skribb tab health",
      icon: "chart",
    });
  }

  return {
    packId: "skribb",
    packName: "Skribb",
    ...(envelope.state === "stale" ? { stale: true, staleNote: sanitizeOpsText(envelope.error, 160, "Stale") } : {}),
    attention,
  };
}

export function skribbCanaryPack(input: SkribbProjectionInput): CanaryPack {
  const { runtime, envelope, env, shortcut } = input;
  if (runtime !== "hosted") {
    return hostedOnlyPack({
      id: "skribb",
      name: "Skribb",
      icon: "chart",
      about: "Hosted Skribb platform operations via the SKRIBB service binding.",
      shortcut,
      settings: SKRIBB_SETTINGS,
      env,
    });
  }
  if (envelope.state === "offline" || envelope.state === "error") {
    const reason = envelope.state === "offline" ? envelope.reason : envelope.error;
    return {
      id: "skribb",
      name: "Skribb",
      icon: "chart",
      about: "Hosted Skribb platform operations via the SKRIBB service binding.",
      execution: "hosted-only",
      ...(shortcut ? { shortcut } : {}),
      summary: envelope.state === "offline" ? "Offline" : "Unavailable",
      entries: [],
      page: {
        blocks: [{
          kind: "properties",
          title: "Skribb status",
          fields: [
            { label: "State", value: envelope.state, tone: envelope.state === "offline" ? "warn" : "bad", mono: true },
            { label: "Detail", value: sanitizeOpsText(reason, 200, "Unavailable") },
            ...settingsFields(SKRIBB_SETTINGS, env),
          ],
        }],
      },
      contributions: skribbContributions(input),
    };
  }

  const snap = envelope.data;
  const staleError = envelope.state === "stale" ? envelope.error : undefined;
  const entries = [...snap.startups.map(startupEntry), ...snap.accounts.map(accountEntry)];
  const summary = `${snap.startups.length} stopped · ${snap.accounts.length} accounts · ${snap.mrrNok} NOK MRR`;

  return {
    id: "skribb",
    name: "Skribb",
    icon: "chart",
    about: "Hosted Skribb platform operations via the SKRIBB service binding.",
    execution: "hosted-only",
    defaultClicks: SKRIBB_DEFAULT_CLICKS,
    operations: SKRIBB_OPERATIONS,
    ...(shortcut ? { shortcut } : {}),
    summary,
    entries,
    page: { blocks: buildOverviewBlocks(snap, staleError) },
    contributions: skribbContributions(input),
    resolveView(command: string, base: View): View | undefined {
      const m = /^packs skribb tab (overview|health|accounts|revenue|growth)$/.exec(command);
      if (!m) return undefined;
      const tab = m[1] as SkribbTab;
      return {
        ...base,
        command,
        title: `Skribb · ${tab[0].toUpperCase()}${tab.slice(1)}`,
        summary: staleError ? `Stale · ${summary}` : summary,
        sections: [],
        blocks: tabBlocks(snap, tab, staleError),
      };
    },
  };
}
