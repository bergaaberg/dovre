/** Made-up answers for Skribb's Live, Visibility, AI and image brief pages. */
import type { Ai, Brief, Briefs } from "../src/canary/skribb/reports/ki.ts";
import type { Live } from "../src/canary/skribb/reports/puls.ts";
import type { SearchRow, Visibility } from "../src/canary/skribb/reports/synlighet.ts";
import { at, NOW, sql } from "./skribb-ops.ts";

const ago = (minutes: number) => sql(minutes / 1440);

/** `Ops.puls`. */
export function puls({ minutes = 60, include = "external" }: { minutes?: number; include?: Live["include"] } = {}): Live {
  return {
    at: new Date(NOW).toISOString(), minutes, include, configured: true, limit: 300,
    visits: { data: [
      { at: ago(1), path: "/lag-nettside", group: "dor", prev: "", source: "sok", host: "google.com", device: "mobil", n: 1 },
      { at: ago(2), path: "/guider/frakt", group: "guide", prev: "/", source: "intern", host: "", device: "desktop", n: 1 },
      { at: ago(3), path: "/kom-i-gang", group: "registrering", prev: "/lag-nettside", source: "intern", host: "", device: "mobil", n: 2 },
      { at: ago(40), path: "/", group: "forside", prev: "", source: "direkte", host: "", device: "desktop", n: 1 },
    ] },
    wizard: { data: [
      { at: ago(2), door: "nettsted", step: "done", detail: "frisor", place: "forside", n: 1 },
      { at: ago(3), door: "nettsted", step: "question", detail: "bransje", place: "forside", n: 1 },
      { at: ago(9), door: "nettsted", step: "opened", detail: "", place: "forside", n: 1 },
    ] },
    hub: { data: [{ at: ago(4), section: "innlegg", product: "blogg", n: 1 }] },
    accounts: { data: [{ at: ago(0.5), kind: "signup" }, { at: ago(150), kind: "trial" }] },
    today: {
      since: at(0.4),
      visits: { data: { groups: { forside: { views: 40, entries: 30 }, dor: { views: 12, entries: 5 }, registrering: { views: 4, entries: 0 } }, sources: { sok: 20, direkte: 10, ki: 5 } } },
      wizard: { data: [{ door: "nettsted", step: "opened", n: 6 }, { door: "nettsted", step: "done", n: 3 }, { door: "nettsted", step: "kept", n: 1 }, { door: "nyhetsbrev", step: "opened", n: 2 }] },
      hub: { data: 17 },
    },
  };
}

/** `Ops.synlighet`. */
export function synlighet({ days = 90, page }: { days?: number; page?: string } = {}): Visibility {
  const row = (key: string, path: string | null, more: Partial<SearchRow> = {}): SearchRow => ({ keys: [key], clicks: 3, impressions: 120, position: 14.26, path, ...more });
  return {
    at: at(0), days, drilled: page ?? null,
    search: { data: {
      apex: { clicks: 40, impressions: 2000, position: 18.4 }, before: { clicks: 25, impressions: 2500, position: 21.04 }, apexShare: 12,
      nearMiss: [row("https://skribb.no/guider/frakt", "/guider/frakt")],
      queries: [row("nettside bedrift", null)],
      pages: [row("https://skribb.no/", "/", { position: 4 }), row("https://skribb.no/å", "/å")],
      hosts: [{ host: "skribb.no", impressions: 300, clicks: 10 }, { host: "kari.skribb.no", impressions: 100, clicks: 2 }],
      pageQueries: page ? [row("frakt bring", null)] : null,
      targets: page ? [{ query: "fraktløsning nettbutikk", row: { keys: ["fraktløsning nettbutikk"], clicks: 1, impressions: 10, position: 8.5 } }, { query: "fraktkostnader", row: null }] : null,
    } },
    zone: { data: { days: 28, total: 1000, ratio: 2.5, ours: 100, crawlers: [{ name: "GPTBot", kind: "answer", requests: 50 }], crawlerTotal: 200, missing: ["Bingbot"] } },
    live: { data: { days: 28, total: 14, pages: 3, rows: [{ host: "skribb.no", path: "/llms.txt", vendor: "ChatGPT-User", requests: 9, failed: 1 }] } },
    signups: { data: { days, total: 11, search: 3, ai: 1, unknown: 2, before: { total: 8, search: 5, ai: 0, unknown: 4 } } },
  };
}

/** `Ops.ki`: the assistant over its budget, and moving a website closed. */
export function ki(): Ai {
  return {
    at: at(0),
    assistant: { mode: "on", dailyBudgetUsd: 5, blocked: null, spentTodayUsd: { data: 5.2 } },
    siteMove: { mode: "on", dailyBudgetUsd: 0, blocked: "AI_GATEWAY missing", moves: { data: { spentTodayUsd: 0.4213, movesLastWeek: 6, stoppedLastWeek: 1, recent: [
      { id: "mv_123", domain: "kari.no", status: "stopped", createdAt: sql(0.2), stoppedBecause: "refusals", pages: 7, failed: [{ slug: "om-oss", why: ["too long", "no heading"] }, { slug: "kontakt", why: [] }], calls: 12, refused: 3, outputTokens: 4500, usd: 0.4213 },
      { id: "mv_124", domain: "ola.no", status: "done", createdAt: sql(1), stoppedBecause: null, pages: 4, failed: [], calls: 8, refused: 0, outputTokens: 2100, usd: 0.2 },
    ] } } },
  };
}

/** `Ops.autocontentMedia`: a held brief, an attached one, and one whose slug can't be named in a write. */
export function autocontentMedia({ status }: { status: Briefs["status"] }): Briefs {
  const brief = (id: string, more: Partial<Brief> = {}): Brief => ({
    id, handle: "fjord", slug: "sjokoladekake", title: "Sjokoladekake på en time", postType: "oppskrift", prompt: "En sjokoladekake på et trebord.\nMykt lys fra venstre.", altText: "Sjokoladekake på et trebord",
    aspect: "16:9", filename: "fjord__sjokoladekake.jpg", status: "pending", hold: 0, releaseMode: null, scheduledFor: null, releasedAt: null, createdAt: sql(2), attachedAt: null, pubTitle: "Fjordnytt", ...more,
  });
  const all = [
    brief("b1", { hold: 1, releaseMode: "schedule", scheduledFor: sql(-2) }),
    brief("b2", { handle: "drom", slug: "natt", title: "God natt", pubTitle: null, status: "attached", attachedAt: sql(1) }),
    brief("b3", { slug: "Not A Slug", title: "Rar adresse" }),
  ];
  return { at: at(0), status, counts: { data: { pending: 2, attached: 1, skipped: 0, total: 3 } }, items: { data: all.filter((b) => status === "all" || b.status === status) }, limit: 50 };
}
