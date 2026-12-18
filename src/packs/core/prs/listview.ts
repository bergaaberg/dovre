/** The pull requests page: my PRs and the ones asking for my review, in views, filtered and sorted (list.ts). */
import { html } from "hono/html";
import type { Snapshot } from "../../../gather.ts";
import { type Pr, prsCount, prsCut } from "../../../sources/ghe.ts";
import { applyPrQuery, choicesOf, CIS, DEFAULT_QUERY, prHref, type PrQuery, SORTS, STATES, type View, viewCounts, VIEWS } from "./list.ts";
import { Empty, type Html, List, PageHeader, Panel, Tabs } from "../../../ui/kit.ts";
import { type AgentOf, prCard, type PrSlots, type SummaryOf } from "../../../pages/inline.ts";
import { failed, prTabs } from "../../../pages/parts.ts";
import { type ForgeView, forgeCan, GITHUB_VIEW } from "../../../forge/types.ts";

export function prsBody(s: Snapshot, summary: SummaryOf, agent?: AgentOf, slots?: PrSlots, forge: ForgeView = GITHUB_VIEW, q: PrQuery = DEFAULT_QUERY, /** `false`: that pack is off here, so no tab. */ on: { dependabot?: boolean; stacks?: boolean } = {}): Html {
  const p = s.prs.ok ? s.prs.value : { mine: [], review: [] };
  const lists = applyPrQuery(p, q);
  const counts = viewCounts(p, q);
  const filtered = !!(q.repo || q.author || q.state || q.ci);
  const views = Tabs({ label: "Views", items: (Object.keys(VIEWS) as View[]).map((v) => ({ href: prHref({ ...q, view: v }), label: VIEWS[v], n: counts[v], current: q.view === v })) });
  const select = (field: string, label: string, options: [string, string][], value: string | undefined, any: string) =>
    html`<label class="field"><span class="label">${label}</span><select name="${field}">${any ? html`<option value="">${any}</option>` : ""}${options.map(([v, l]) => html`<option value="${v}"${v === value ? html` selected` : ""}>${l}</option>`)}</select></label>`;
  const c = choicesOf(p);
  const keepRepo = q.repo && !c.repos.includes(q.repo) ? [q.repo] : [];
  const keepAuthor = q.author && !c.authors.includes(q.author) ? [q.author] : [];
  const form = html`<form method="get" action="/prs" class="pr-filter" data-autofilter>${q.view !== "all" ? html`<input type="hidden" name="view" value="${q.view}">` : ""}<div class="fields">
${select("sort", "Sort", Object.entries(SORTS), q.sort, "")}
${select("repo", "Repo", [...c.repos, ...keepRepo].map((r) => [r, r.replace(`${s.org}/`, "")]), q.repo, "Any repo")}
${select("author", "Author", [...c.authors, ...keepAuthor].map((a) => [a, a]), q.author, "Anyone")}
${select("state", "State", Object.entries(STATES), q.state, "Any state")}
${select("ci", "CI", Object.entries(CIS), q.ci, "Any")}
<div class="field buttons"><noscript><button type="submit" class="sm">Apply</button></noscript>${filtered || q.view !== "all" || q.sort !== "attention" ? html`<a class="btn sm" href="/prs?reset=1">Reset</a>` : ""}</div>
</div></form>`;
  // A list the forge cut short says so: these are the ones last touched, and how many there are in all (#540).
  const cutFoot = (which: "mine" | "review") => {
    const all = prsCut(p, which);
    return all ? html`The ${p[which].length} most recently updated of ${all}. The rest are on ${forge.name}.` : undefined;
  };
  const panel = (title: string, list: Pr[] | null, showAuthor: boolean, empty: string, which: "mine" | "review") =>
    list === null ? "" : Panel({ title, meta: String(list.length), flush: true, foot: cutFoot(which), children: list.length ? List(list.map((x) => prCard(x, { org: s.org, summary, agent, showAuthor, slots, forge }))) : Empty({ title: filtered || q.view !== "all" ? "None match" : empty }) });
  const body = html`${PageHeader({ title: "Pull requests", sub: `${prsCount(p, "review")} to review · ${prsCount(p, "mine")} open`, tabs: prTabs("list", forgeCan(forge, "stacks") && on.stacks !== false, forgeCan(forge, "dependabot") && on.dependabot !== false) })}
${failed("Pull requests", s.prs)}
<div data-live id="prs-views" class="pr-views">${views}</div>
${form}
<div data-live id="prs">
${panel("Review requested", lists.review, true, "No reviews asked of you", "review")}
${panel("Mine", lists.mine, false, "No open PRs", "mine")}
</div>`;
  return body;
}
