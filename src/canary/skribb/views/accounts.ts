/** Accounts: every account by what it is, whether it's used and whether it pays, and one account's own page. */
import type { ActionDescriptor, Block, FieldValue, LeafBlock, TabItem } from "../../blocks.ts";
import type { Entry } from "../../pack.ts";
import { type Account, isActive, isNew, isQuiet, pickAccounts, tellsProducts, typeLabel } from "../accounts.ts";
import { ago, count, day, kroner, plural, timeOf, when } from "../format.ts";
import { dataOf } from "../reports/area.ts";
import type { Publication } from "../reports/skribenter.ts";
import { ACCOUNT_TYPES, ACCOUNT_VIEWS, type AccountType, type AccountView, SKRIBB_WRITE_KINDS, safeOpsId, sanitizeOpsText } from "../types.ts";
import { accountCommand, area, type Cell, type Ctx, flag, metrics, report, safely, section, table } from "./kit.ts";

export type AccountPick = { type?: AccountType; view?: AccountView };

const STATUS: Record<Account["status"], Cell> = { active: "Active", paused: { text: "Paused", tone: "warn" }, deleted: { text: "Deleted", tone: "bad" } };
const text = (c: Cell) => (typeof c === "string" ? c : c.text);

const paysText = (a: Account): string => (a.paying === undefined ? "Unknown" : a.paying ? `${kroner(a.paying.ore)}/mo` : "Nothing");
const seenText = (a: Account, now: number) => (a.seenAt === undefined ? "Unknown" : ago(a.seenAt, now));

/** What the account has done, in a line: its posts, its names, or how it stands still. */
function activityOf(a: Account, now: number): string {
  if (a.status === "deleted") return a.purgeAfter ? `Gone for good ${day(a.purgeAfter, now)}` : "Being deleted";
  const parts = [
    ...(a.posts > 0 ? [`${plural(a.posts, "post")}${a.lastPostAt ? `, last ${ago(a.lastPostAt, now)}` : ""}`] : []),
    ...(a.domains?.length ? [a.domains.length > 2 ? plural(a.domains.length, "domain") : a.domains.join(", ")] : []),
  ];
  if (parts.length > 0) return parts.join(" · ");
  return a.publications.length > 0 ? "Nothing published yet" : "No publication";
}

const command = (pick: AccountPick) =>
  pick.type || pick.view ? `packs skribb accounts${pick.type ? ` --type ${pick.type}` : ""}${pick.view ? ` --view ${pick.view}` : ""}` : "packs skribb tab accounts";

function chips(ctx: Ctx, all: readonly Account[], pick: AccountPick, products: boolean): Block[] {
  const chip = (label: string, next: AccountPick): TabItem => ({
    label,
    command: command(next),
    count: pickAccounts(all, ctx.now, next.type, next.view).length,
    active: next.type === pick.type && next.view === pick.view,
  });
  const types = ACCOUNT_TYPES.filter((t) => t.id === pick.type || all.some((a) => a.type === t.id));
  return [
    { kind: "tabs", title: "By type", items: [chip("All", { view: pick.view }), ...types.map((t) => chip(typeLabel(t.id, products), { type: t.id, view: pick.view }))] },
    { kind: "tabs", title: "By use", items: [chip("Everyone", { type: pick.type }), ...ACCOUNT_VIEWS.map((v) => chip(v.label, { type: pick.type, view: v.id }))] },
  ];
}

const has = (a: Account, key: keyof Account) => a[key] !== undefined;

function numbers(all: readonly Account[], now: number): Block {
  const own = all.filter((a) => a.type !== "house" && a.status !== "deleted");
  const of = (f: (a: Account) => boolean) => count(own.filter(f).length);
  const seen = own.some((a) => has(a, "seenAt"));
  const known = own.every((a) => has(a, "paying"));
  const deleted = all.filter((a) => a.status === "deleted").length;
  const paused = all.filter((a) => a.status === "paused").length;
  return metrics("Accounts", [
    { label: "Accounts", value: count(own.length), ...(deleted > 0 ? { note: `And ${count(deleted)} being deleted` } : {}) },
    { label: "New, 7 days", value: of((a) => isNew(a, now, 7)), note: `${of((a) => isNew(a, now))} in 30 days` },
    { label: "Active, 7 days", value: seen ? of((a) => isActive(a, now)) : "—", note: seen ? "Used the hub" : "Skribb doesn't send visits yet" },
    { label: "Quiet, 28 days", value: seen ? of((a) => isQuiet(a, now)) : "—", note: "Not seen for four weeks" },
    { label: "Paying", value: known ? of((a) => !!a.paying) : "—", ...(known ? {} : { note: "Revenue couldn't be read" }) },
    paused > 0 && { label: "Paused", value: count(paused), tone: "warn" as const },
  ]);
}

export function accountsBlocks(ctx: Ctx, pick: AccountPick = {}): Block[] {
  const { snap, now } = ctx;
  return report("skribenter", snap.reports.skribenter, (s) => [
    ...area("Accounts", s.roster, (roster) => {
      const all = ctx.accounts ?? [];
      const products = tellsProducts(roster);
      const picked = pickAccounts(all, now, pick.type, pick.view);
      return [
        numbers(all, now),
        ...chips(ctx, all, pick, products),
        section("Every account", products ? undefined : "Skribb doesn't say yet whether a publication is a website, a shop or a newsletter, so those are listed together.", [
          table(picked.length > 200 ? "Newest" : undefined, ["Account", "Type", "Doing", "Paying", "Last seen", { label: "Signed up", minor: true }, { label: "Status", minor: true }],
            picked.map((a) => ({
              id: a.id,
              command: accountCommand(ctx, { id: a.id }),
              cells: [a.name, typeLabel(a.type, products), activityOf(a, now), paysText(a), seenText(a, now), day(a.createdAt, now), STATUS[a.status]],
            })), "No accounts like that."),
        ]),
      ];
    }),
    ...area("Warned for inactivity", s.runway, (rows) => [
      table("Warned for inactivity", ["Account", "Kind", "Warned", { label: "Days left", num: true }],
        [...rows].sort((a, b) => a.daysLeft - b.daysLeft).map((r, i) => ({
          id: `runway-${i}`,
          command: accountCommand(ctx, { email: r.email }),
          cells: [r.email, r.type === "leser" ? "Reader" : "Creator", day(r.startedAt, now), flag(r.daysLeft <= 7 ? 1 : 0, count(r.daysLeft), "warn")],
        })), "Nobody has been warned."),
    ]),
    ...area("This week's spotlight", s.spotlight, (p) => [
      section("This week's spotlight", p.showing ? `Showing ${p.showing.title}${p.pinned ? ", pinned by hand" : ""}.` : "Nothing is showing.", [
        table(undefined, ["Candidate", "By", "Address"], p.candidates.map((c) => ({ id: c.subdomain, cells: [`${c.title}${c.isPinned ? " (pinned)" : ""}`, c.writerName, c.subdomain] })), "No candidates."),
      ]),
    ]),
  ]);
}

/** Pause or Resume, whichever changes something. An account under deletion has neither. */
function toggle(a: Account): ActionDescriptor[] {
  if (a.status === "deleted") return [];
  const pausing = a.status === "active";
  const verb = pausing ? "Pause" : "Resume";
  return [{
    id: `${pausing ? "pause" : "resume"}-${a.id}`,
    op: SKRIBB_WRITE_KINDS.toggleAccount,
    label: `${verb} account`,
    question: pausing ? `Pause ${sanitizeOpsText(a.name, 80)}? They lose access to Skribb at once and can't sign in until it's resumed.` : `Resume ${sanitizeOpsText(a.name, 80)}? They can sign in again.`,
    writeKind: SKRIBB_WRITE_KINDS.toggleAccount,
    version: a.status,
    tone: pausing ? "bad" : "ok",
  }];
}

const PRODUCT: Record<string, string> = { nettsted: "Website", nettbutikk: "Shop", nyhetsbrev: "Newsletter", publikasjon: "Publication" };

function publicationsTable(pubs: Publication[], now: number): LeafBlock {
  const kinds = pubs.some((p) => p.productIntent !== undefined);
  return table("Publications", ["Publication", "Address", ...(kinds ? ["Made as"] : []), { label: "Posts", num: true }, "Last post", { label: "Came from", minor: true }],
    pubs.map((p) => ({
      id: p.id,
      cells: [
        p.title, p.subdomain, ...(kinds ? [PRODUCT[p.productIntent ?? ""] ?? "Not said"] : []),
        p.posts === undefined ? "Unknown" : count(p.posts), p.lastPostAt === undefined ? "Unknown" : ago(p.lastPostAt, now), p.signupSource ?? "Direct",
      ],
    })), "No publications.");
}

/** One account's page. Undefined for an id that can't be addressed, so it's listed but not linked. */
export function accountEntry({ snap, now }: Ctx, a: Account): Entry | undefined {
  if (safeOpsId(a.id) !== a.id) return undefined;
  const products = tellsProducts(dataOf(snap.reports.skribenter.data?.roster) ?? []);
  const field = (label: string, value: string, more: Partial<FieldValue> = {}): FieldValue => ({ label, value: sanitizeOpsText(value, 300), ...more });
  const status = STATUS[a.status];
  const names = dataOf(snap.reports.domener.data?.portfolio)?.domains.filter((d) => !d.platform && d.writerEmail.toLowerCase() === a.email.toLowerCase()) ?? [];
  const blocks = safely("Publications and domains", () => [
    publicationsTable(a.publications, now),
    ...(names.length > 0
      ? [table("Domains", ["Domain", "Status", "Expires", "Renews itself"], [...names].sort((x, y) => (timeOf(x.expiresAt) ?? 0) - (timeOf(y.expiresAt) ?? 0)).map((d) => ({
          id: d.domain, cells: [d.displayDomain, d.status, day(d.expiresAt, now), d.autoRenew ? "Yes" : { text: "No", tone: "warn" as const }],
        })))]
      : []),
  ]) as LeafBlock[];
  return {
    id: `acct-${a.id}`,
    title: sanitizeOpsText(a.name, 80),
    note: `${typeLabel(a.type, products)} · ${text(status)}`,
    detail: sanitizeOpsText(a.email, 120),
    detailNote: a.handle ? `@${sanitizeOpsText(a.handle, 60)}` : undefined,
    group: "Accounts",
    properties: [
      field("Email", a.email),
      field("Type", typeLabel(a.type, products)),
      field("Status", text(status), typeof status === "string" ? {} : { tone: status.tone }),
      field("Paying", a.paying ? `${paysText(a)} for ${a.paying.parts.join(", ") || "a plan"}${a.paying.since ? `, since ${day(a.paying.since, now)}` : ""}` : paysText(a)),
      field("Doing", activityOf(a, now)),
      field("Last seen", seenText(a, now)),
      field("Signed up", when(a.createdAt, now)),
      ...(a.purgeAfter ? [field("Gone for good", when(a.purgeAfter, now), { tone: "bad" })] : []),
      ...(a.domains === undefined ? [field("Domains", "Couldn't be read")] : names.length === 0 ? [field("Domains", a.domains.join(", ") || "None")] : []),
    ],
    blocks,
    actions: toggle(a),
  };
}
