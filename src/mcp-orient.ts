/**
 * Core MCP orientation tools (dovre#596): read-only composite views (`dovre_map`, `dovre_brief`,
 * `dovre_next`) built generically from shown non-private packs (`Pack.orient`, `bino`, `needs`,
 * `list` share), the forge snapshot, local checkouts, active agent runs, and `memlet_memories`.
 * Core never names a specific pack or instance.
 */
import type { D1 } from "./db.ts";
import type { Snapshot } from "./gather.ts";
import { type Need, needsOf } from "./home/needs.ts";
import { contextFrom, needsFrom, orientFrom, sharedFrom } from "./packs/registry.ts";
import type { ListItem, Pack, PackContext, PackTool } from "./packs/types.ts";

export type CoreOrientRun = {
  id: string;
  repo: string;
  harness: string;
  status: string;
  prompt: string;
  startedAt: number;
};

export type CoreOrientDeps = {
  shown: () => Pack[];
  ctxOf: (p: Pack) => PackContext;
  snapshot?: () => Snapshot | undefined;
  checkouts?: () => string[];
  runs?: () => CoreOrientRun[];
  db: () => D1 | undefined;
  log: (line: string) => void;
};

export type CoreOrientTool = { name: string; tool: PackTool; readonly: true };

const MAX_REPO_LEN = 120;
const MAX_AREA_LEN = 60;
const RECENT_RUN_MS = 24 * 3600_000;

function cleanFilter(raw: unknown, max: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
  if (!s || s.includes("..")) return undefined;
  return s;
}

const shortName = (s: string) => s.split("/").pop()?.toLowerCase() ?? s.toLowerCase();

export function repoMatches(candidate: string | undefined, query: string): boolean {
  if (!candidate) return false;
  const c = candidate.trim().toLowerCase();
  const q = query.trim().toLowerCase();
  if (!c || !q) return false;
  return c === q || shortName(c) === shortName(q);
}

function needMatches(n: Need, filter: { repo?: string; area?: string }): boolean {
  if (filter.repo && !repoMatches(n.repo, filter.repo) && !n.title.toLowerCase().includes(shortName(filter.repo))) return false;
  if (filter.area) {
    const a = filter.area.toLowerCase();
    const hay = `${n.title} ${n.line ?? ""} ${n.label ?? ""}`.toLowerCase();
    if (!hay.includes(a)) return false;
  }
  return true;
}

function packEnv(deps: CoreOrientDeps) {
  const publicPacks = deps.shown().filter((p) => !p.manifest.private);
  const packLog = (id: string, line: string) => deps.log(`orient: ${id}: ${line}`);
  return { publicPacks, packLog, handles: orientFrom(publicPacks, deps.ctxOf, packLog) };
}

function allNeeds(deps: CoreOrientDeps, snap: Snapshot | undefined): Need[] {
  const { publicPacks, packLog } = packEnv(deps);
  const fromSnap = snap ? needsOf(snap) : [];
  const fromPacks = needsFrom(publicPacks, deps.ctxOf, [], packLog);
  return [...fromSnap, ...fromPacks].sort((a, b) => a.rank - b.rank || b.at - a.at);
}

async function memletNotes(db: D1 | undefined, repo: string): Promise<string[]> {
  if (!db) return [];
  const full = repo.toLowerCase();
  const short = shortName(repo);
  const scopes = [...new Set([`app:${full}`, `app:${short}`])];
  try {
    const placeholders = scopes.map(() => "?").join(", ");
    const { results } = await db
      .prepare(`SELECT kind, text FROM memlet_memories WHERE scope IN (${placeholders}) ORDER BY updated_at DESC LIMIT 20`)
      .bind(...scopes)
      .all<{ kind: string; text: string }>();
    return results.map((r) => `- [${r.kind}] ${r.text}`);
  } catch {
    return [];
  }
}

function forgeRepos(snap: Snapshot | undefined): string[] {
  if (!snap) return [];
  const repos = new Set<string>();
  if (snap.prs.ok) {
    for (const p of snap.prs.value.mine) repos.add(p.repo);
    for (const p of snap.prs.value.review) repos.add(p.repo);
  }
  if (snap.deploys.ok) for (const d of snap.deploys.value) repos.add(d.repo);
  if (snap.moves.ok) for (const m of snap.moves.value) repos.add(m.repo);
  return [...repos].sort((a, b) => a.localeCompare(b));
}

async function buildMap(deps: CoreOrientDeps): Promise<string> {
  const { publicPacks, packLog, handles } = packEnv(deps);
  const snap = deps.snapshot?.();

  const sections: string[] = [];

  const catalogEntries = await Promise.all(
    handles.filter((h) => h.map).map(async (h) => ({ name: h.name, lines: await h.map!() })),
  );
  const withCatalog = catalogEntries.filter((e) => e.lines.length > 0);
  if (withCatalog.length) {
    sections.push(
      `## Catalog\n${withCatalog.map((e) => `### ${e.name}\n${e.lines.map((l) => `- ${l}`).join("\n")}`).join("\n\n")}`,
    );
  }

  const checkouts = deps.checkouts?.() ?? [];
  if (checkouts.length) {
    sections.push(`## Local checkouts (${checkouts.length})\n${checkouts.slice(0, 60).map((c) => `- ${c}`).join("\n")}`);
  }

  const active = forgeRepos(snap);
  if (active.length) {
    sections.push(`## Active forge repos\n${active.slice(0, 60).map((r) => `- ${r}`).join("\n")}`);
  }

  const said = contextFrom(publicPacks, deps.ctxOf, packLog);
  if (said.length) {
    sections.push(`## Connected systems\n${said.map((b) => `- **${b.name}**: ${b.text.replace(/\n+/g, " | ")}`).join("\n")}`);
  }

  return sections.length ? sections.join("\n\n") : "No repos, checkouts, or connected systems are visible yet.";
}

async function buildBrief(deps: CoreOrientDeps, repo: string): Promise<string> {
  const { handles } = packEnv(deps);
  const snap = deps.snapshot?.();
  const sections: string[] = [];

  const packBriefs = await Promise.all(
    handles.filter((h) => h.brief).map(async (h) => ({ name: h.name, text: await h.brief!(repo) })),
  );
  for (const b of packBriefs) {
    if (b.text) sections.push(`## ${b.name}\n${b.text}`);
  }

  if (snap?.prs.ok) {
    const prs = [...snap.prs.value.review, ...snap.prs.value.mine].filter((p) => repoMatches(p.repo, repo));
    if (prs.length) {
      sections.push(
        `## Pull requests (${prs.length})\n${prs
          .slice(0, 20)
          .map((p) => `- #${p.number} ${p.title} [${p.checks ?? "unknown"} / ${p.review ?? "pending"}] (${p.url})`)
          .join("\n")}`,
      );
    }
  }

  if (snap?.deploys.ok) {
    const deploys = snap.deploys.value.filter((d) => repoMatches(d.repo, repo));
    if (deploys.length) {
      sections.push(
        `## Waiting deploys (${deploys.length})\n${deploys
          .slice(0, 10)
          .map((d) => `- ${d.name} (${d.envs.map((e) => e.name).join(", ")}) @ ${d.sha.slice(0, 7)} by ${d.actor}`)
          .join("\n")}`,
      );
    }
  }

  const now = Date.now();
  const runs = (deps.runs?.() ?? []).filter(
    (r) => repoMatches(r.repo, repo) && (r.status === "running" || now - r.startedAt < RECENT_RUN_MS),
  );
  if (runs.length) {
    sections.push(
      `## Agent runs (${runs.length})\n${runs
        .slice(0, 15)
        .map((r) => `- [${r.status}] ${r.harness}: ${r.prompt.replace(/\s+/g, " ").trim().slice(0, 120)}`)
        .join("\n")}`,
    );
  }

  const needs = allNeeds(deps, snap).filter((n) => needMatches(n, { repo }));
  if (needs.length) {
    sections.push(
      `## Needs attention (${needs.length})\n${needs
        .slice(0, 15)
        .map((n) => `- [${n.tone}] ${n.title}${n.line ? ` — ${n.line}` : ""}`)
        .join("\n")}`,
    );
  }

  const notes = await memletNotes(deps.db(), repo);
  if (notes.length) {
    sections.push(`## Remembered notes\n${notes.join("\n")}`);
  }

  if (!sections.length) {
    return `No brief data found for "${repo}". Try dovre_map to see known repos and systems.`;
  }
  return `# Brief: ${repo}\n\n${sections.join("\n\n")}`;
}

async function buildNext(deps: CoreOrientDeps, filter: { repo?: string; area?: string }): Promise<string> {
  const { publicPacks, packLog, handles } = packEnv(deps);
  const snap = deps.snapshot?.();
  const sections: string[] = [];

  const needs = allNeeds(deps, snap).filter((n) => needMatches(n, filter));
  if (needs.length) {
    sections.push(
      `## Needs attention (${needs.length})\n${needs
        .slice(0, 20)
        .map((n) => `- [${n.tone}] ${n.title}${n.line ? ` — ${n.line}` : ""}`)
        .join("\n")}`,
    );
  }

  const packNext = await Promise.all(
    handles.filter((h) => h.next).map(async (h) => ({ name: h.name, lines: await h.next!(filter) })),
  );
  for (const p of packNext) {
    if (p.lines.length) {
      sections.push(`## ${p.name}\n${p.lines.map((l) => `- ${l}`).join("\n")}`);
    }
  }

  const list = sharedFrom(publicPacks, deps.ctxOf, "list", packLog);
  if (list) {
    const items: ListItem[] = await list.items().catch(() => []);
    const open = items.filter((i) => i.state !== "done").filter((i) => {
      const text = `${i.title} ${i.notes}`.toLowerCase();
      if (filter.repo && !text.includes(shortName(filter.repo))) return false;
      if (filter.area && !text.includes(filter.area.toLowerCase())) return false;
      return true;
    });
    if (open.length) {
      sections.push(
        `## Open list (${open.length})\n${open
          .slice(0, 20)
          .map((i) => `- [${i.state}] ${i.title}${i.due ? ` (due ${i.due})` : ""}`)
          .join("\n")}`,
      );
    }
  }

  return sections.length ? sections.join("\n\n") : "Nothing queued or waiting right now.";
}

/** Core's built-in read-only MCP orientation tools (`dovre_map`, `dovre_brief`, `dovre_next`). */
export function coreOrientTools(deps: CoreOrientDeps): CoreOrientTool[] {
  return [
    {
      name: "dovre_map",
      readonly: true,
      tool: {
        name: "map",
        readOnly: true,
        description: "Overview of repos, local checkouts, active forge repos, and connected systems known to this Dovre. Read-only.",
        input: { type: "object", properties: {} },
        run: async () => ({ text: await buildMap(deps) }),
      },
    },
    {
      name: "dovre_brief",
      readonly: true,
      tool: {
        name: "brief",
        readOnly: true,
        description: "One-call onboarding brief for a repo or app: pack context (architecture, decisions, audits, health), open PRs, waiting deploys, active agents, open needs, and memlet notes. Read-only.",
        input: {
          type: "object",
          properties: { repo: { type: "string", description: "Repo name (e.g. dovre or owner/dovre)", maxLength: MAX_REPO_LEN } },
          required: ["repo"],
        },
        run: async (args) => {
          const repo = cleanFilter(args.repo, MAX_REPO_LEN);
          if (!repo) return { text: "Give a valid repo name (e.g. dovre or owner/dovre).", error: true };
          return { text: await buildBrief(deps, repo) };
        },
      },
    },
    {
      name: "dovre_next",
      readonly: true,
      tool: {
        name: "next",
        readOnly: true,
        description: "Prioritized next work, open needs, blockers, and pending items across this Dovre, optionally filtered by repo or area. Read-only.",
        input: {
          type: "object",
          properties: {
            repo: { type: "string", description: "Optional repo filter", maxLength: MAX_REPO_LEN },
            area: { type: "string", description: "Optional area/domain filter", maxLength: MAX_AREA_LEN },
          },
        },
        run: async (args) => {
          const repo = cleanFilter(args.repo, MAX_REPO_LEN);
          const area = cleanFilter(args.area, MAX_AREA_LEN);
          return { text: await buildNext(deps, { ...(repo ? { repo } : {}), ...(area ? { area } : {}) }) };
        },
      },
    },
  ];
}
