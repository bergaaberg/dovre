/** What the Live page makes of Skribb's rows: minute buckets, the newest as lines, and today's steps. */
import { timeOf } from "./format.ts";
import type { Area } from "./reports/area.ts";
import type { Live, Visit, WizardRow } from "./reports/puls.ts";

const say = (words: Readonly<Record<string, string>>, key: string) => (Object.hasOwn(words, key) ? words[key]! : key);
const rows = <T>(a: Area<T[]> | null): T[] => (a && "data" in a ? a.data : []);

const SOURCE: Record<string, string> = {
  sok: "Search", ki: "AI assistants", sosial: "Social", publikasjon: "Reader blogs", epost: "Email", direkte: "Direct or unknown", annen: "Other sites",
};
const GROUP: Record<string, string> = {
  forside: "the front page", dor: "a product door", guide: "a guide", sammenligning: "a comparison", produkt: "a package or product",
  registrering: "the sign-up page", konto: "the log-in", utviklere: "the developer pages", hub: "the hub", annet: "another page",
};
const DOOR: Record<string, string> = { nettsted: "website", nettbutikk: "online shop", nyhetsbrev: "newsletter", publikasjon: "publication" };
const PLACE: Record<string, string> = { forside: "from the front page", sammenligning: "from a comparison", domene: "from the domain page" };
const DEVICE: Record<string, string> = { mobil: "Phone", desktop: "Desktop" };

export const sourceName = (key: string) => say(SOURCE, key);
export const doorName = (key: string) => say(DOOR, key);

function wizardLine(r: WizardRow): string {
  const steps: Record<string, string> = {
    opened: r.detail === "resumed" ? "picked up again" : "opened",
    question: r.detail ? `reached «${r.detail}»` : "answered a question",
    firm: "found their firm",
    done: r.detail ? `saw the finished page (${r.detail})` : "saw the finished page",
    about: r.detail === "written" ? "Blekk wrote «About us»" : r.detail === "removed" ? "removed «About us»" : `«About us» ${r.detail || "step"}`,
    kept: "signed up and kept the page",
    dropped: "signed up without the page",
  };
  const place = Object.hasOwn(PLACE, r.place) ? `, ${PLACE[r.place]}` : "";
  return `Wizard, ${doorName(r.door)}: ${say(steps, r.step)}${place}`;
}

const arrival = (v: Visit) => `Arrived from ${sourceName(v.source)}${v.host ? ` (${v.host})` : ""}`;

export type Line = { ms: number; what: string; path?: string; note?: string; good?: boolean };

/** Pages that say somebody is weighing it up, so they're worth a line even when they came from inside. */
const MOMENTS = new Set(["dor", "produkt", "registrering"]);

/** Every row as a line, newest first. Without `all`, only the ones that say something moved. */
export function lines(p: Live, all: boolean, max = 60): Line[] {
  const out: Line[] = [];
  const add = (at: string, line: Omit<Line, "ms">) => {
    const ms = timeOf(at);
    if (ms !== null) out.push({ ms, ...line });
  };
  for (const v of rows(p.visits)) {
    const inside = v.source === "intern";
    if (inside && !all && !MOMENTS.has(v.group)) continue;
    add(v.at, {
      what: inside ? `Went on to ${say(GROUP, v.group)}` : arrival(v), path: v.path,
      note: [say(DEVICE, v.device), v.n > 1 ? `${v.n} times` : ""].filter(Boolean).join(", "),
    });
  }
  for (const w of rows(p.wizard)) {
    if (all || w.step !== "question") add(w.at, { what: wizardLine(w), good: w.step === "done" || w.step === "kept" });
  }
  if (all) for (const h of rows(p.hub)) add(h.at, { what: `A creator opened ${h.section === "hjem" ? "the hub" : h.section}`, note: h.product });
  const from = (timeOf(p.at) ?? 0) - p.minutes * 60_000;
  for (const a of rows(p.accounts)) {
    if ((timeOf(a.at) ?? 0) >= from) add(a.at, { what: a.kind === "signup" ? "New account" : "Trial started", good: true });
  }
  return out.sort((a, b) => b.ms - a.ms).slice(0, max);
}

export type Minutes = Record<"starts" | "arrivals" | "views" | "wizard" | "hub" | "accounts", number[]>;

/** The window in 60 equal parts, oldest first; the last is the one under way. */
export function perMinute(p: Live): Minutes {
  const parts = 60;
  const size = Math.max(1, Math.round(p.minutes / parts)) * 60_000;
  const end = Math.floor((timeOf(p.at) ?? 0) / size) * size + size;
  const zero = () => new Array<number>(parts).fill(0);
  const out: Minutes = { starts: zero().map((_, i) => end - (parts - i) * size), arrivals: zero(), views: zero(), wizard: zero(), hub: zero(), accounts: zero() };
  const add = (series: number[], at: string, by: number) => {
    const ms = timeOf(at);
    const i = ms === null ? -1 : parts - 1 - Math.floor((end - 1 - ms) / size);
    if (i >= 0 && i < parts) series[i]! += by;
  };
  for (const v of rows(p.visits)) add(v.source === "intern" ? out.views : out.arrivals, v.at, v.n || 1);
  for (const w of rows(p.wizard)) add(out.wizard, w.at, w.n || 1);
  for (const h of rows(p.hub)) add(out.hub, h.at, h.n || 1);
  for (const a of rows(p.accounts)) add(out.accounts, a.at, 1);
  return out;
}

export const sum = (series: readonly number[]) => series.reduce((a, b) => a + b, 0);
/** The latest `minutes` of a series over a window this long: at least one part of it. */
export const latest = (series: readonly number[], minutes: number, window: number) => sum(series.slice(-Math.max(1, Math.round((minutes * series.length) / window))));

/** Kinds that hit Skribb's limit: their oldest rows are missing, so the numbers are a floor. */
export const cutShort = (p: Live): string[] =>
  [[p.visits, "page views"], [p.wizard, "wizard steps"], [p.hub, "hub views"]].flatMap(([a, name]) => (rows(a as Area<unknown[]> | null).length >= p.limit ? [name as string] : []));

const sinceMidnight = (p: Live, kind: "signup" | "trial") => rows(p.accounts).filter((a) => a.kind === kind && (timeOf(a.at) ?? 0) >= (timeOf(p.today.since) ?? 0)).length;
export const signupsToday = (p: Live) => sinceMidnight(p, "signup");
export const trialsToday = (p: Live) => sinceMidnight(p, "trial");

/** Today from arrival to account. Rows side by side, not journeys: no step is part of the one before. */
export function todaySteps(p: Live): { label: string; value: number }[] | undefined {
  const { visits, wizard } = p.today;
  if (!visits || !wizard || "error" in visits || "error" in wizard) return undefined;
  const { groups } = visits.data;
  const views = (key: string) => groups[key]?.views ?? 0;
  const step = (name: string) => sum(wizard.data.filter((r) => r.step === name).map((r) => r.n));
  return [
    { label: "Arrived", value: sum(Object.values(groups).map((g) => g.entries)) },
    { label: "Viewed a door or package", value: views("dor") + views("produkt") },
    { label: "Opened a wizard", value: step("opened") },
    { label: "Saw the finished page", value: step("done") },
    { label: "Viewed the sign-up page", value: views("registrering") },
    { label: "Made an account", value: signupsToday(p) },
  ];
}

/** Today's wizards, the most opened first. */
export function wizardsToday(p: Live): { door: string; opened: number; done: number; kept: number }[] {
  const doors = new Map<string, { door: string; opened: number; done: number; kept: number }>();
  for (const r of rows(p.today.wizard)) {
    if (r.step !== "opened" && r.step !== "done" && r.step !== "kept") continue;
    const d = doors.get(r.door) ?? { door: r.door, opened: 0, done: 0, kept: 0 };
    d[r.step] += r.n;
    doors.set(r.door, d);
  }
  return [...doors.values()].sort((a, b) => b.opened - a.opened);
}
