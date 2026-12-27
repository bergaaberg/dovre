/**
 * Hosted-only canary projection for the Skribb ops pack (#691): its tabs, one page per account,
 * and what it puts in Now.
 */
import type { Block } from "../blocks.ts";
import { hostedOnlyPack, type RuntimeKind, type ServiceEnvelope, settingsFields } from "../hosted.ts";
import type { CanaryPack, Entry, View } from "../pack.ts";
import type { AttentionItem, PackContribution } from "../projections.ts";
import { type Account, accountsOf } from "./accounts.ts";
import { customerLoader, lookupView, type ReadCustomer } from "./customer.ts";
import { boxOf, mailboxLoader, type ReadMailbox, recordView } from "./mailbox.ts";
import { emailLoader, type ReadEmail, sampleBase, windowOf } from "./email.ts";
import { incidentBase, type ReadStatus, statusLoader } from "./incidents.ts";
import { briefBase, pagesLoader, pageTab, type ReadPages } from "./pages.ts";
import { clock, kroner, plural, timeOf } from "./format.ts";
import { dataOf } from "./reports/area.ts";
import { SKRIBB_OPERATIONS } from "./operations.ts";
import type { Helse } from "./reports/helse.ts";
import type { SkribbSnapshot } from "./reports.ts";
import {
  ACCOUNT_TYPES,
  ACCOUNT_VIEWS,
  SKRIBB_DEFAULT_CLICKS,
  SKRIBB_SETTINGS,
  SKRIBB_TABS,
  type SkribbTab,
  safeOpsId,
  sanitizeOpsText,
} from "./types.ts";
import { accountEntry, type AccountPick, type Ctx, pickedCommands, tabBlocks } from "./views/index.ts";

export type SkribbProjectionInput = {
  runtime: RuntimeKind;
  envelope: ServiceEnvelope<SkribbSnapshot>;
  env?: Record<string, string | undefined>;
  shortcut?: string;
  now?: number;
  /** Reads one customer's full record when their page is opened. */
  readCustomer?: ReadCustomer;
  /** Reads one box of Skribb's mailbox when it, or something in it, is opened. */
  readMailbox?: ReadMailbox;
  /** Reads the public status page when it, or an incident on it, is opened. */
  readStatus?: ReadStatus;
  /** Reads the email figures and the sample mails when their pages are opened. */
  readEmail?: ReadEmail;
  /** Reads Live, Visibility, AI and the image briefs when they're opened. */
  readPages?: ReadPages;
};

const IDENTITY = {
  id: "skribb",
  name: "Skribb",
  icon: "chart",
  about: "What's happening at Skribb: live visits, health, status page, accounts, revenue, growth, visibility, domains, email, mailbox and AI, read through the SKRIBB service binding.",
} as const;

/** What stands wrong with the platform. Failing jobs, not ones whose window is too short to say. */
function attentionOf(h: Helse, now: number): AttentionItem[] {
  const out: AttentionItem[] = [];
  const add = (key: string, item: Pick<AttentionItem, "kind" | "title" | "note" | "icon">) =>
    out.push({ id: `skribb-${key.replace(":", "-")}`, dedupeKey: `skribb:${key}`, timestamp: now, command: "packs skribb tab health", ...item });
  for (const s of dataOf(h.feed)?.provisioningFailures ?? []) {
    add(`startup:${safeOpsId(s.handle || s.hostname)}`, { kind: "failed_checks", title: `${sanitizeOpsText(s.hostname, 80)} startup stopped`, note: sanitizeOpsText(s.step, 40, "setup"), icon: "alert" });
  }
  const states: Record<string, string> = { feiler: "is failing", sen: "is overdue", aldri: "never ran" };
  for (const j of dataOf(h.jobs) ?? []) {
    if (!Object.hasOwn(states, j.state)) continue;
    add(`job:${safeOpsId(j.job)}`, { kind: "failed_checks", title: `Skribb job ${sanitizeOpsText(j.job, 60, "job")} ${states[j.state]}`, note: j.errorCount > 0 ? plural(j.errorCount, "error") : "Late", icon: "alert" });
  }
  const checks = h.integrity.filter((c) => c.result?.ok !== true);
  if (checks.length > 0) {
    add("checks", { kind: "pending_decision", title: `Skribb: ${plural(checks.length, "check")} ${checks.length === 1 ? "needs" : "need"} a look`, note: sanitizeOpsText(checks.map((c) => c.title).join(", "), 120), icon: "chart" });
  }
  const seen = new Set<string>();
  return out.filter((a) => !seen.has(a.id) && seen.add(a.id));
}

export function skribbContributions(input: SkribbProjectionInput): PackContribution {
  const { runtime, envelope } = input;
  const base = { packId: IDENTITY.id, packName: IDENTITY.name };
  if (runtime !== "hosted" || envelope.state === "offline") return base;
  const stale = (why: string) => ({ ...base, stale: true, staleNote: sanitizeOpsText(why, 160, "Couldn't be read") });
  if (envelope.state === "error") return stale(envelope.error);
  const helse = envelope.data.reports.helse;
  if (helse.data === undefined) return stale(helse.error);
  let attention: AttentionItem[];
  try {
    attention = attentionOf(helse.data, input.now ?? Date.now());
  } catch {
    return stale("Skribb's health report had a shape this pack doesn't know.");
  }
  const why = envelope.state === "stale" ? envelope.error : helse.error;
  return { ...(why ? stale(why) : base), attention };
}

/** Which tab a command opens, and the account filter that goes with it. */
function parse(command: string): { tab: SkribbTab; pick?: AccountPick } | undefined {
  const read = pageTab(command);
  if (read) return { tab: read };
  const tab = /^packs skribb tab ([a-z]+)$/.exec(command)?.[1];
  if (tab) return SKRIBB_TABS.some((t) => t.id === tab) ? { tab: tab as SkribbTab } : undefined;
  if (boxOf(command)) return { tab: "mailbox" };
  if (windowOf(command)) return { tab: "email" };
  const m = /^packs skribb accounts(?: --type ([a-z-]+))?(?: --view ([a-z]+))?$/.exec(command);
  if (!m) return undefined;
  const type = ACCOUNT_TYPES.find((t) => t.id === m[1])?.id;
  const view = ACCOUNT_VIEWS.find((v) => v.id === m[2])?.id;
  return (m[1] && !type) || (m[2] && !view) ? undefined : { tab: "accounts", pick: { type, view } };
}

/** The accounts, or none known when Skribb's answer can't be joined; the Accounts tab says why. */
function joined(snap: SkribbSnapshot): Account[] | undefined {
  try {
    return accountsOf(snap);
  } catch {
    return undefined;
  }
}

/** One entry per account; an odd one is left out rather than taking the workspace with it. */
function entriesOf(ctx: Ctx): Entry[] {
  const seen = new Set<string>();
  return (ctx.accounts ?? []).flatMap((a) => {
    try {
      const entry = accountEntry(ctx, a);
      if (!entry || seen.has(entry.id)) return [];
      seen.add(entry.id);
      return [entry];
    } catch {
      return [];
    }
  });
}

export function skribbCanaryPack(input: SkribbProjectionInput): CanaryPack {
  const { runtime, envelope, env, shortcut } = input;
  if (runtime !== "hosted") return hostedOnlyPack({ ...IDENTITY, shortcut, settings: SKRIBB_SETTINGS, env });
  const base = { ...IDENTITY, execution: "hosted-only" as const, ...(shortcut ? { shortcut } : {}) };
  if (envelope.state === "offline" || envelope.state === "error") {
    const offline = envelope.state === "offline";
    return {
      ...base,
      summary: offline ? "Offline" : "Unavailable",
      entries: [],
      page: {
        blocks: [{
          kind: "properties",
          title: "Skribb status",
          fields: [
            { label: "State", value: envelope.state, tone: offline ? "warn" : "bad", mono: true },
            { label: "Detail", value: sanitizeOpsText(offline ? envelope.reason : envelope.error, 200, "Unavailable") },
            ...settingsFields(SKRIBB_SETTINGS, env),
          ],
        }],
      },
      contributions: skribbContributions(input),
    };
  }

  const snap = envelope.data;
  const ctx: Ctx = { snap, now: input.now ?? Date.now(), accounts: joined(snap) };
  const at = timeOf(snap.generatedAt);
  const own = ctx.accounts?.filter((a) => a.type !== "house" && a.status !== "deleted").length;
  const mrr = dataOf(snap.reports.inntekt.data?.mrr)?.totalMrrOre;
  const summary = [
    ...(envelope.state === "stale" ? ["Stale"] : []),
    ...(own === undefined ? [] : [plural(own, "account")]),
    ...(typeof mrr === "number" ? [`${kroner(mrr)} MRR`] : []),
    at === null ? "Read just now" : `Read ${clock(at)}`,
  ].join(" · ");
  const page = (tab: SkribbTab, pick?: AccountPick): Block[] => {
    const blocks = tabBlocks(ctx, tab, pick);
    if (envelope.state !== "stale") return blocks;
    const note: Block = { kind: "properties", title: "Stale", fields: [{ label: "Latest read failed", value: sanitizeOpsText(envelope.error, 200, "Refresh failed"), tone: "warn" }] };
    return [blocks[0]!, note, ...blocks.slice(1)];
  };

  /** What an account opened from Accounts is listed among, and goes back to: the same ones, filter and all. */
  const listed = (view: View, pick?: AccountPick): View["sections"] => {
    const rows = new Map(view.sections.flatMap((s) => s.rows).map((r) => [r.command, r]));
    try {
      return [{ title: "Accounts", rows: pickedCommands(ctx, pick).flatMap((c) => rows.get(c) ?? []) }];
    } catch {
      return [];
    }
  };
  const loaders = [
    ...(input.readMailbox ? [mailboxLoader(ctx, input.readMailbox)] : []),
    ...(input.readStatus ? [statusLoader(ctx, input.readStatus)] : []),
    ...(input.readEmail ? [emailLoader(ctx, input.readEmail)] : []),
    ...(input.readPages ? [pagesLoader(ctx, input.readPages)] : []),
    ...(input.readCustomer ? [customerLoader(ctx, input.readCustomer)] : []),
  ];

  return {
    ...base,
    defaultClicks: SKRIBB_DEFAULT_CLICKS,
    operations: SKRIBB_OPERATIONS,
    summary,
    entries: entriesOf(ctx),
    page: { blocks: page("overview") },
    contributions: skribbContributions(input),
    async loadView(command, view) {
      for (const load of loaders) {
        const opened = await load(command, view);
        if (opened) return opened;
      }
      return undefined;
    },
    resolveView(command: string, view: View): View | undefined {
      const to = parse(command);
      if (!to) return lookupView(command, view) ?? recordView(command, view) ?? incidentBase(command, view) ?? sampleBase(command, view) ?? briefBase(command, view);
      const title = `Skribb · ${SKRIBB_TABS.find((t) => t.id === to.tab)!.label}`;
      return { ...view, command, title, summary, sections: to.tab === "accounts" ? listed(view, to.pick) : [], blocks: page(to.tab, to.pick) };
    },
  };
}
