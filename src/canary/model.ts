/** Fictional workspace for the offline demo and Worker smoke test. */
import { demoSessions, demoSnapshot } from "../demo/fixtures.ts";
import { feedOf } from "../home/feed.ts";
import { needsOf } from "../home/needs.ts";
import { blocksToText } from "./blocks.ts";
import { viewFor, workspace, type Pack, type Entry, type View } from "./pack.ts";
export type { Row, View } from "./pack.ts";

type DemoPack = Omit<Pack, "entries"> & { entries: (Entry & { url?: string })[] };

function adapters(snapshot: ReturnType<typeof demoSnapshot>, now: number): DemoPack[] {
  const prs = snapshot.prs.ok ? snapshot.prs.value : { mine: [], review: [] };
  const sessions = demoSessions(now);
  return [
    { id: "agents", shortcut: "a", name: "Agents", icon: "agents", about: "Follow coding sessions across repositories.",
      entries: [...sessions.live, ...sessions.recent].map(s => ({
        id: s.sessionId, title: s.title ?? s.sessionId, note: [s.repo, s.branch].filter(Boolean).join(" · "),
        detail: s.lastPrompt ?? "No prompt", group: !s.live ? "Recent" : s.status === "busy" ? "Running" : "Idle",
      })) },
    { id: "prs", shortcut: "p", name: "Pull requests", icon: "pr", about: "Track reviews and checks across the organization.",
      entries: [...prs.review, ...prs.mine].map(p => ({
        url: p.url, id: p.repo.split("/").pop() + "-" + p.number, title: p.title, note: p.repo + " #" + p.number,
        detail: [p.author, p.branch, p.checks, "+" + p.additions + " −" + p.deletions].join(" · "),
        group: prs.review.includes(p) ? "Review requested" : "Yours",
      })) },
    { id: "deploys", shortcut: "d", name: "Deploys", icon: "rocket", about: "Inspect releases waiting for approval.",
      entries: (snapshot.deploys.ok ? snapshot.deploys.value : []).map(d => ({
        id: String(d.id), title: d.title, note: d.repo + " · " + d.branch,
        detail: [d.actor, d.sha, ...d.envs.map(e => e.name)].join(" · "), group: "Awaiting approval",
      })) },
    { id: "tasks", shortcut: "t", name: "Tasks", icon: "tasks", layout: "board", about: "Organize the week on a task board.",
      entries: [
        { id: "FJ-82", title: "Check the mobile menu", note: "Web · Today", group: "To do", detail: "Check the collapsed navigation in portrait and landscape." },
        { id: "FJ-81", title: "Draft release notes", note: "Web · Today", group: "To do", detail: "Summarize the new filters and link the migration guide." },
        { id: "FJ-80", title: "Move search to the new index", note: "API · Tomorrow", group: "In progress", detail: "Compare the staging results before switching traffic." },
        { id: "FJ-79", title: "Verify preview links", note: "Web · Yesterday", group: "Done", detail: "All three links opened the correct tab." },
      ] },
  ];
}

export function catalog(now = Date.now(), snapshot = demoSnapshot(now)) {
  const packs = adapters(snapshot, now);
  return workspace("Northwind demo", packs, views => {
    const pages: View[] = [];
    const add = (view: View) => pages.push(view);
    const pullRequests = new Map(packs.flatMap(p => p.entries.flatMap(e =>
      e.url ? [[e.url, "packs " + p.id + " show " + e.id] as const] : [])));
    const needs = needsOf(snapshot).map(n => ({
      title: n.title, note: n.line ?? "", icon: n.kind === "deploy" ? "rocket" as const : n.kind === "ci" ? "alert" as const : "pr" as const,
      command: pullRequests.get(n.url ?? "")
        ?? (n.kind === "deploy" ? "packs deploys" : undefined),
    }));
    add({ command: "needs", title: "Waiting for you", summary: "All requests in priority order", layout: "list",
      sections: [{ title: "Requests", rows: needs }] });
    const activity = feedOf(snapshot, now, 6).map(e => ({
      title: e.who + " " + e.what, note: [e.title, e.repo].filter(Boolean).join(" · "),
    }));
    const rows = (id: string, group: string) => views.get("packs " + id)!.sections.find(s => s.title === group)?.rows ?? [];
    const running = rows("agents", "Running");
    const due = rows("tasks", "To do");
    add({ command: "now", title: "Right now", summary: needs.length + " waiting for you · " + running.length + " running",
      layout: "overview", sections: [
        { title: "Waiting for you", rows: needs.length > 3 ? [...needs.slice(0, 3), { title: "See all " + needs.length + " requests →", command: "needs", note: "" }] : needs },
        { title: "In motion", rows: running },
        { title: "Recent activity", rows: activity.slice(0, 3) },
        { title: "Up next", rows: due.slice(0, 1) },
      ] });
    add({ command: "today", title: "Today", summary: due.length + " tasks due today", layout: "overview",
      sections: [{ title: "Your plan", rows: due }, { title: "Review requested", rows: rows("prs", "Review requested") },
        { title: "Last 24 hours", rows: activity }] });
    return pages;
  });
}

export function plain(v: View) {
  const more = v.app ? ["", v.app.note] : [];
  if (v.blocks?.length) return [v.title, v.summary, "", ...blocksToText(v.blocks), ...more].join("\n");
  return [v.title, v.summary, ...v.sections.flatMap(s => ["", s.title.toUpperCase(),
    ...s.rows.map(r => "  " + r.title + (r.note ? " · " + r.note : "") + (r.command ? "\n    → " + r.command : ""))]), ...more].join("\n");
}

/** A source is a catalog command containing this record, never a caller-supplied return URL. */
export function inspection(views: Map<string, View>, record: View, from?: string) {
  if (record.layout !== "detail") return;
  for (const key of [from, "packs " + record.pack]) {
    const source = key && viewFor(views, key);
    if (!source || source.layout === "detail" || source.command === "help") continue;
    const seen = new Set<string>();
    const sections = source.sections.flatMap(section => {
      const rows = section.rows.filter(({ command }) => {
        if (!command || seen.has(command) || views.get(command)?.layout !== "detail") return false;
        seen.add(command);
        return true;
      });
      return rows.length ? [{ title: section.title, rows }] : [];
    });
    const commands = [...seen];
    const index = commands.indexOf(record.command);
    if (index >= 0) return { source, sections, commands, index };
  }
}
