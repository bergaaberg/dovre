/**
 * Skribb's accounts, joined from three reports: the roster, who pays (Revenue) and who owns which
 * domain (Domains). What a report didn't say stays unknown: never "free", never "no domain".
 */
import { timeOf } from "./format.ts";
import { dataOf } from "./reports/area.ts";
import type { PayingAccount } from "./reports/inntekt.ts";
import type { Publication, Writer } from "./reports/skribenter.ts";
import type { SkribbSnapshot } from "./reports.ts";
import { ACCOUNT_TYPES, type AccountType, type AccountView } from "./types.ts";

export type Account = {
  id: string;
  name: string;
  handle: string;
  email: string;
  status: "active" | "paused" | "deleted";
  purgeAfter: string | null;
  /** Undefined when Skribb hasn't said enough to tell. */
  type?: AccountType;
  /** What it's billed for; null when it pays nothing, undefined when Revenue couldn't say. */
  paying?: { ore: number; parts: string[]; since: string | null } | null;
  createdAt: string;
  /** Null when never seen, undefined when Skribb doesn't track it. */
  seenAt?: string | null;
  posts: number;
  lastPostAt: string | null;
  publications: Publication[];
  /** Undefined when neither the roster nor Domains could say. */
  domains?: string[];
};

/** Whether Skribb says what each publication is for (skribb#4316). Without it a shop can't be told from a blog. */
export const tellsProducts = (roster: readonly Writer[]) =>
  roster.some((w) => "domains" in w || w.publications.some((p) => "productIntent" in p || "hasPageTree" in p || "house" in p));

/** A publication might be any product until Skribb says what each is for. */
export function typeLabel(type: AccountType | undefined, products: boolean): string {
  if (!type) return "Not known";
  return type === "publication" && !products ? "Site or publication" : ACCOUNT_TYPES.find((t) => t.id === type)!.label;
}

function typeOf(w: Writer, domains: string[] | undefined, moving: number): AccountType | undefined {
  if (w.publications.length > 0 && w.publications.every((p) => p.house === true)) return "house";
  const own = w.publications.filter((p) => !p.house);
  if (own.length === 0) {
    if ((domains?.length ?? 0) > 0 || moving > 0) return "domain-only";
    return domains ? "bare" : undefined;
  }
  if (own.some((p) => p.productIntent === "nettbutikk" || p.shopEnabled === true || (p.orders ?? 0) > 0)) return "shop";
  if (own.some((p) => p.productIntent === "nettsted" || p.hasPageTree === true || (p.sitePages ?? 0) > 0)) return "website";
  if (own.some((p) => p.productIntent === "nyhetsbrev")) return "newsletter";
  return "publication";
}

/** Where an account stands. */
export const statusOf = (w: Writer): Account["status"] => (w.deletedAt ? "deleted" : w.status === "suspended" ? "paused" : "active");

const push = (map: Map<string, string[]>, key: string, value: string) => map.set(key, [...(map.get(key) ?? []), value]);

/** Every account, newest first; undefined when the roster itself couldn't be read. */
export function accountsOf(snap: SkribbSnapshot): Account[] | undefined {
  const roster = dataOf(snap.reports.skribenter.data?.roster);
  if (!roster) return undefined;
  const payers = dataOf(snap.reports.inntekt.data?.accounts);
  const payerBy = payers && new Map<string, PayingAccount>(payers.map((p) => [p.writerId, p]));
  const domener = snap.reports.domener.data;
  const portfolio = dataOf(domener?.portfolio);
  const domainsBy = new Map<string, string[]>();
  for (const d of portfolio?.domains ?? []) {
    if (!d.platform && d.status === "active") push(domainsBy, d.writerEmail.toLowerCase(), d.displayDomain);
  }
  const transfers = dataOf(domener?.transfers);
  const movingBy = new Map<string, string[]>();
  for (const t of [...(transfers?.waitingOnCustomer ?? []), ...(transfers?.waitingOnUs ?? [])]) push(movingBy, t.writerEmail.toLowerCase(), t.displayDomain);

  return roster
    .map((w): Account => {
      const email = w.email.toLowerCase();
      // A cut portfolio can't say an account has none.
      const found = domainsBy.get(email);
      const domains = w.domains?.map((d) => d.domain) ?? found ?? (portfolio && !portfolio.truncated ? [] : undefined);
      const payer = payerBy?.get(w.id);
      const lastPosts = w.publications.map((p) => p.lastPostAt ?? null).filter((t): t is string => timeOf(t) !== null);
      return {
        id: w.id,
        name: w.displayName || w.handle || w.id,
        handle: w.handle,
        email: w.email,
        status: statusOf(w),
        purgeAfter: w.purgeAfter,
        type: typeOf(w, domains, w.transfers ?? movingBy.get(email)?.length ?? 0),
        paying: payer ? { ore: payer.mrrOre, parts: payer.parts.map((p) => p.label), since: payer.since } : payerBy ? null : undefined,
        createdAt: w.createdAt,
        ...("lastActiveAt" in w ? { seenAt: w.lastActiveAt ?? null } : {}),
        posts: w.publications.reduce((n, p) => n + (p.posts ?? 0), 0),
        lastPostAt: lastPosts.sort((a, b) => timeOf(b)! - timeOf(a)!)[0] ?? null,
        publications: w.publications,
        domains,
      };
    })
    .sort((a, b) => (timeOf(b.createdAt) ?? 0) - (timeOf(a.createdAt) ?? 0));
}

const within = (ts: string | null | undefined, days: number, now: number) => {
  const ms = timeOf(ts);
  return ms !== null && now - ms <= days * 86_400_000;
};

export const isNew = (a: Account, now: number, days = 30) => within(a.createdAt, days, now);
export const isActive = (a: Account, now: number) => a.status === "active" && within(a.seenAt, 7, now);
/** Not seen for four weeks, and old enough for that to mean something. */
export const isQuiet = (a: Account, now: number) =>
  a.status === "active" && a.seenAt !== undefined && !within(a.seenAt, 28, now) && !within(a.createdAt, 28, now);

const IN_VIEW: Record<AccountView, (a: Account, now: number) => boolean> = {
  new: isNew,
  active: isActive,
  quiet: isQuiet,
  paying: (a) => !!a.paying,
};

/** Accounts of a type and in a view. Skribb's own are left out unless asked for by type. */
export function pickAccounts(all: readonly Account[], now: number, type?: AccountType, view?: AccountView): Account[] {
  return all.filter((a) => (type ? a.type === type : a.type !== "house") && (!view || IN_VIEW[view](a, now)));
}
