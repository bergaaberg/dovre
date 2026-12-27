/** Growth's words and sums: products, wizard steps, and signup events folded per week. */
import { count } from "./format.ts";
import type { SignupJourneyWeek, Wizard } from "./reports/vekst.ts";

const PRODUCTS: Record<string, string> = { nettsted: "Website", nettbutikk: "Shop", nyhetsbrev: "Newsletter", publikasjon: "Publication", unknown: "Not known" };
const SOURCES: Record<string, string> = { guide: "Guide", sammenligning: "Comparison", verktoy: "Tool", flate: "Skribb's own pages", direkte: "Direct or unmarked" };
const PLACES: Record<string, string> = { "": "the door itself", forside: "front page", sammenligning: "comparison", domene: "domain search", guide: "guides", start: "Get started", produkter: "products page" };
const QUESTIONS: Record<string, string> = {
  firm: "The business", pick: "Pick", offerings: "What they offer", model: "Kind of page", contact: "Contact", look: "Look",
  art: "Images", domain: "Domain", about: "About", paid: "Free or paid", address: "Address",
};
const REFUSED: Record<string, string> = { taken: "address taken", format: "address invalid", reserved: "address reserved", blocked: "blocked", name: "name", title: "title", business_name: "business name", org_number: "org number" };

const say = (map: Record<string, string>, key: string) => (Object.hasOwn(map, key) ? map[key]! : key);

export const productLabel = (key: string, none = "Not known") => (key === "" ? none : say(PRODUCTS, key));
export const sourceLabel = (key: string) => say(SOURCES, key);
export const planLabel = (key: string) => (key === "" ? "No plan picked" : key === "litt" ? "Litt" : key === "mer" ? "Mer" : key);
export const wishLabel = (key: string) => (key === "ja" ? "Wanted a domain" : key === "nei" ? "Didn't" : key || "Not asked");

/** Products in the order Skribb sells them, only those in the answer. */
export const inProductOrder = <T>(by: Record<string, T>): [string, T][] =>
  ["publikasjon", "nyhetsbrev", "nettsted", "nettbutikk", "unknown"].flatMap((k): [string, T][] => (Object.hasOwn(by, k) ? [[k, by[k]!]] : []));

/** Counts by product, most first: «Website 12, Shop 3». */
export const byProduct = (counts: Record<string, number>, none = "nothing picked") =>
  Object.entries(counts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${productLabel(k, none)} ${count(n)}`).join(", ");

export const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

/** The newsletter and publication wizards have no business to find, and end on a look. */
const isReadingDoor = (door: string) => door === "nyhetsbrev" || door === "publikasjon";
/** Reached only by going back from a finished page, so their counts are edits, not drop-off. */
const EDITS = new Set(["model", "contact", "look"]);

/** How many openings reached each question, and how many the step before it lost (null for an edit). */
export function questionSteps(w: Wizard): { label: string; count: number; lost: number | null }[] {
  let before = w.opened;
  return (w.questions ?? []).map((q) => {
    const label = say(QUESTIONS, q.question);
    if (!isReadingDoor(w.door) && EDITS.has(q.question)) return { label: `${label} (edited after)`, count: q.count, lost: null };
    const lost = Math.max(0, before - q.count);
    before = q.count;
    return { label, count: q.count, lost };
  });
}

/** Where a wizard was opened from and why the form turned some back. */
export function wizardNote(w: Wizard): string {
  return [
    w.places.some((p) => p.place !== "") ? `From ${w.places.map((p) => `${say(PLACES, p.place)} ${count(p.count)}`).join(", ")}` : "",
    w.refused?.length ? `turned back: ${w.refused.map((r) => `${say(REFUSED, r.error)} ${count(r.count)}`).join(", ")}` : "",
  ].filter(Boolean).join("; ") || "—";
}

export type JourneyLine = { kind: "Way in" | "Product"; key: string; created: number; refused: number };

/** One week's setups by way in and by product, and its sign-in events by what they were for. */
export function journeyOf(week: SignupJourneyWeek): { created: number; refused: number; lines: JourneyLine[]; intents: Record<string, number> } {
  const lines = new Map<string, JourneyLine>();
  const intents: Record<string, number> = {};
  let created = 0;
  let refused = 0;
  for (const r of week.counts) {
    if (!(r.events > 0)) continue;
    if (r.method !== "setup") {
      const intent = r.intent === "creator" || r.intent === "reader" ? r.intent : "unknown";
      intents[intent] = (intents[intent] ?? 0) + r.events;
      continue;
    }
    if (r.step !== "created" && r.step !== "refused") continue;
    if (r.step === "created") created += r.events;
    else refused += r.events;
    for (const [kind, key] of [["Way in", r.entry || "unknown"], ["Product", r.product || "unknown"]] as const) {
      const line = lines.get(`${kind} ${key}`) ?? { kind, key, created: 0, refused: 0 };
      line[r.step] += r.events;
      lines.set(`${kind} ${key}`, line);
    }
  }
  return { created, refused, lines: [...lines.values()].sort((a, b) => b.kind.localeCompare(a.kind) || b.created - a.created), intents };
}
