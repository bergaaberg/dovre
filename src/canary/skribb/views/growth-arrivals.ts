/** Growth's second half, before there is an account: the way in, the first question, the wizards and the sources. */
import type { Block } from "../../blocks.ts";
import { count, day, plural, share } from "../format.ts";
import type { SignupJourneyWeek, Sources, StartQuestion, Vekst, Wizard } from "../reports/vekst.ts";
import { byProduct, journeyOf, productLabel, questionSteps, total, wizardNote } from "../signup.ts";
import { area, type Cell, type Line, section, table } from "./kit.ts";

const WAY: Record<string, string> = { wizard: "The wizard", direct: "Straight to signup" };
const DAY = 86_400_000;

function journeyBlock(weeks: SignupJourneyWeek[], now: number): Block {
  const lines: Line[] = [];
  const signIns: string[] = [];
  weeks.forEach((w, i) => {
    const j = journeyOf(w);
    const until = Date.parse(w.until);
    const label = `${day(w.from, now)} to ${day(Number.isFinite(until) ? new Date(until - DAY).toISOString() : w.until, now)}`;
    const add = (what: string, created: number, refused: number) => lines.push({ id: `way-${i}-${lines.length}`, cells: [label, what, count(created), count(refused), share(refused, created + refused)] });
    add("Everyone", j.created, j.refused);
    for (const l of j.lines) add(l.kind === "Product" ? productLabel(l.key) : (Object.hasOwn(WAY, l.key) ? WAY[l.key]! : "Way in not known"), l.created, l.refused);
    if (total(j.intents) > 0) signIns.push(`${label}: ${count(j.intents.creator ?? 0)} for creators, ${count(j.intents.reader ?? 0)} for readers, ${count(j.intents.unknown ?? 0)} not known.`);
  });
  return section("The way in", `The last two full weeks.${signIns.length > 0 ? ` Sign-in events, ${signIns.join(" ")}` : ""}`, [
    table(undefined, ["Week", "Who", { label: "Made", num: true }, { label: "Turned back", num: true }, { label: "Share turned back", num: true, minor: true }], lines, "No signups measured."),
  ]);
}

function questionBlock(s: StartQuestion): Block {
  const went = total(s.picked);
  const closed = total(s.left);
  return section("The first question", "What do you want to make first? The last seven days, counted per visit.", [
    table(undefined, ["What happened", { label: "Visits", num: true }, { label: "Share", num: true }, "Picked", "Also wanted"], [
      { id: "opened", cells: ["Opened it", count(s.opened), "", s.back > 0 ? `${count(s.back)} came back from a wizard` : "", ""] },
      { id: "went", cells: ["Went on to a wizard", count(went), share(went, s.opened), byProduct(s.picked), byProduct(s.also.videre)] },
      { id: "closed", cells: ["Closed it", count(closed), share(closed, s.opened), byProduct(s.left), byProduct(s.also.lukket)] },
    ]),
  ]);
}

function wizardBlocks(wizards: Wizard[]): Block[] {
  const of = (n: number, w: Wizard) => `${count(n)} (${share(n, w.opened)})`;
  const steps: Line[] = wizards.flatMap((w) => {
    const qs = questionSteps(w);
    const worst = Math.max(0, ...qs.map((q) => q.lost ?? 0));
    return qs.map((q, i): Line => {
      const lost: Cell = q.lost === null ? "—" : q.lost > 0 && q.lost === worst ? `${count(q.lost)}, the most` : count(q.lost);
      return { id: `q-${w.door}-${i}`, cells: [productLabel(w.door), q.label, count(q.count), share(q.count, w.opened), lost] };
    });
  });
  return [
    section("The wizards", "The last seven days, counted per opening.", [
      table(undefined, ["Wizard", { label: "Opened", num: true }, { label: "Finished", num: true }, { label: "Made an account", num: true }, { label: "Lost at signup", num: true }, { label: "Where from", minor: true }],
        wizards.map((w) => ({ id: w.door, cells: [productLabel(w.door), count(w.opened), of(w.done, w), of(w.kept, w), count(w.dropped), wizardNote(w)] })), "Nobody opened a wizard."),
      ...(steps.length > 0 ? [table(undefined, ["Wizard", "Question", { label: "Reached", num: true }, { label: "Of openings", num: true }, { label: "Lost before it", num: true }], steps)] : []),
    ]),
  ];
}

const sourcesBlock = (s: Sources): Block =>
  section("Where publications came from", `${plural(s.total, "publication")}, by the button their creator pressed.`, [
    table(undefined, ["Kind", { label: "Publications", num: true }, { label: "Share", num: true }], s.kinds.map((k) => ({ id: k.kind, cells: [k.label, count(k.count), share(k.count, s.total)] })), "No sources yet."),
    ...(s.pages.length > 0 ? [table(undefined, ["Page", "Kind", { label: "Publications", num: true }], s.pages.map((p, i) => ({ id: `page-${i}`, cells: [p.label, p.kindLabel, count(p.count)] })))] : []),
  ]);

export function arrivalBlocks(v: Vekst, now: number): Block[] {
  return [
    ...area("The way in", v.journey, (weeks) => [journeyBlock(weeks, now)]),
    ...area("The first question", v.start, (s) => [questionBlock(s)]),
    ...area("The wizards", v.wizard, wizardBlocks),
    ...area("Where publications came from", v.sources, (s) => [sourcesBlock(s)]),
  ];
}
