/** Node-only, opt-in agent host. Web requests can select only a cached target and a fixed harness. */
import { logAction } from "../actions/deploys.ts";
import type { InteractiveTask, rexBridge } from "../bridge/rex.ts";
import type { D1 } from "../db.ts";
import type { Hub } from "../live.ts";
import { owns } from "../owners.ts";
import type { Ghe } from "../sources/ghe.ts";
import { checkout } from "./checkout.ts";
import type { CanaryPack, Workspace } from "./pack.ts";
import { createSnapshotStore, type SourceStatus } from "./snapshot.ts";

type GitItem = {
  number: number; title: string; state: string; pull_request?: unknown;
  head?: { sha: string }; base?: { repo: { full_name: string } };
};
type Target = { kind: "session" } | { kind: "resume"; pane: string }
  | { kind: "issue"; number: number } | { kind: "review"; number: number; head: string };
type Host = Pick<ReturnType<typeof rexBridge>, "interactive" | "sessions">;
type SessionList = Awaited<ReturnType<Host["sessions"]>>;

export type RexDesk = {
  current(): Workspace;
  act(command: string, version: string, agent: string): Promise<boolean>;
  refresh?(id?: string): Promise<void>;
  statuses?(): Record<string, SourceStatus>;
  start?(): void;
  stop?(): void;
  hub?: Hub;
};

type SnapshotView = { views: Workspace; targets: Map<string, Target> };

export async function rexDesk(o: {
  repo: string;
  owners: string;
  enabled?: (agent: "codex" | "claude" | "agy") => boolean;
  cwd: string;
  log: string;
  loadGit?: () => Promise<string>;
  bridge: Host;
  github?: Pick<Ghe, "rest">;
  db: D1;
  refreshMs?: number;
  now?: () => number;
}) {
  const { repo, bridge, github } = o;
  if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i.test(repo) || !owns(o.owners, repo.split("/")[0])) {
    throw new Error("Checkout outside REPO_OWNERS");
  }
  const agentsOn = (["codex", "claude", "agy"] as const).filter(o.enabled ?? (() => true));
  if (!agentsOn.length) throw new Error("Enable at least one of codex, claude or agy in AGENT_HARNESSES.");
  const base = "/repos/" + repo;
  const started = new Date(o.now?.() ?? Date.now());
  const refreshMs = o.refreshMs ?? 30_000;

  const readItems = async (): Promise<GitItem[]> => {
    if (!github) return [];
    const [issues, pulls] = await Promise.all([
      github.rest<GitItem[]>(base + "/issues?state=open&per_page=30"),
      github.rest<GitItem[]>(base + "/pulls?state=open&per_page=30"),
    ]);
    return [...issues.filter((i) => !i.pull_request), ...pulls];
  };

  function build(statuses: Record<string, SourceStatus>): SnapshotView {
    const log = (statuses.git?.data as string | null) ?? o.log;
    const sessions = (statuses.rex?.data as SessionList | null) ?? [];
    const githubStatus = statuses.github;
    const items = githubStatus?.data as GitItem[] | null;

    const targets = new Map<string, Target>();
    targets.set("packs agents", { kind: "session" });
    const groups: Record<string, string> = { waiting: "Needs input", busy: "Working", idle: "Idle", unknown: "Connected" };
    const agents: CanaryPack = {
      id: "agents",
      shortcut: "a",
      name: "Agents",
      icon: "agents",
      about: "Interactive sessions in Rex. Switching away keeps the agent running.",
      entries: sessions
        .filter((s) => s.repo === repo && s.rexPane && agentsOn.some((a) => a === s.harness))
        .map((s) => {
          targets.set("packs agents show " + s.sessionId, { kind: "resume", pane: s.rexPane! });
          const harness = s.harness ?? "Agent";
          return {
            id: s.sessionId,
            title: s.title || harness,
            note: harness + " · " + repo,
            group: Object.hasOwn(groups, s.status ?? "") ? groups[s.status!] : "Connected",
            detail: "Continue in the existing Rex pane on this Mac.",
            detailNote: harness,
          };
        }),
    };
    agents.entries.sort((a, b) => Object.values(groups).indexOf(a.group) - Object.values(groups).indexOf(b.group));
    if (!agents.entries.length) {
      agents.summary = statuses.rex?.state === "error"
        ? "Rex unavailable"
        : statuses.rex?.state === "stale"
          ? "No live sessions (stale)"
          : "No live sessions in this repository";
    }
    const packs = [agents];
    if (github) {
      for (const review of [false, true]) {
        const id = review ? "prs" : "issues";
        const ghSummary =
          githubStatus?.state === "error"
            ? "GitHub unavailable"
            : githubStatus?.state === "stale"
              ? "GitHub stale"
              : undefined;
        packs.push({
          id,
          name: review ? "Pull requests" : "Issues",
          shortcut: review ? "p" : "i",
          icon: review ? "pr" : "tasks",
          about: "Open on " + repo + " · Most recent GitHub results",
          summary: items ? ghSummary : "GitHub unavailable",
          entries: (items ?? [])
            .filter((i) => !!i.head === review)
            .flatMap((i) => {
              if (!Number.isSafeInteger(i.number) || i.number < 1 || i.state !== "open") return [];
              const head = i.head?.sha;
              if (review && (!head || !/^[a-f0-9]{40}$/.test(head) || i.base?.repo.full_name.toLowerCase() !== repo)) return [];
              targets.set(
                "packs " + id + " show " + i.number,
                head ? { kind: "review", number: i.number, head } : { kind: "issue", number: i.number },
              );
              return [{
                id: String(i.number),
                title: i.title,
                note: repo + " #" + i.number,
                group: "Open",
                detail: head
                  ? "Review the diff at " + head.slice(0, 12) + " in Rex. Ask for findings in the session."
                  : "Start work on this issue in the current checkout.",
                detailNote: head ? "Review" : "Issue",
              }];
            }),
        });
      }
    }
    const views = checkout(log, started, packs);
    for (const [command, target] of targets) {
      views.get(command)!.rex = {
        kind: target.kind,
        repo,
        agents: agentsOn,
        version: target.kind === "review" ? target.head : command,
      };
    }
    return { views, targets };
  }

  const store = createSnapshotStore<SnapshotView>({
    scope: { repos: [repo], activeRepo: repo, activeCwd: o.cwd },
    now: o.now,
    sources: [
      {
        id: "git",
        label: "Local Git",
        intervalMs: o.loadGit ? refreshMs : 0,
        load: o.loadGit ?? (async () => o.log),
        isEmpty: (data) => (data as string).length === 0,
      },
      {
        id: "rex",
        label: "Rex sessions",
        intervalMs: refreshMs,
        load: () => bridge.sessions(),
        isEmpty: (data) => (data as SessionList).filter((s) => s.repo === repo && s.rexPane).length === 0,
      },
      {
        id: "github",
        label: "GitHub",
        enabled: Boolean(github),
        intervalMs: github ? refreshMs : 0,
        load: readItems,
        isEmpty: (data) => (data as GitItem[]).length === 0,
      },
    ],
    build,
    signature: (snap, statuses) =>
      JSON.stringify({
        states: Object.values(statuses).map((s) => [s.id, s.state, s.error]),
        commands: [...snap.views.keys()],
        titles: [...snap.views.values()].map((v) => [v.command, v.title, v.summary]),
      }),
  });

  store.seed("git", o.log);
  await store.refresh();

  const act = async (command: string, version: string, agent: string) => {
    const snap = store.current();
    const target = snap.targets.get(command);
    if (!target || snap.views.get(command)?.rex?.version !== version) return false;
    const audit = { kind: "agents.rex", target: repo + " " + command };
    let ok = false;
    try {
      let task: InteractiveTask;
      if (target.kind === "resume") task = target;
      else {
        if (agent !== "codex" && agent !== "claude" && agent !== "agy") return false;
        if (!agentsOn.includes(agent)) return false;
        if (target.kind !== "session") {
          const path = target.kind === "review" ? "/pulls/" : "/issues/";
          const live = await github!.rest<GitItem>(base + path + target.number);
          if (live.state !== "open" || live.number !== target.number) return false;
          if (
            target.kind === "review"
              ? live.head?.sha !== target.head || live.base?.repo.full_name.toLowerCase() !== repo
              : !!live.pull_request
          ) {
            return false;
          }
        }
        task = { ...target, agent };
      }
      await bridge.interactive(repo, o.cwd, task);
      ok = true;
      return true;
    } catch {
      return false;
    } finally {
      await logAction(o.db, { ...audit, ok });
      void store.refresh("rex").catch(() => {});
    }
  };

  return {
    current: () => store.current().views,
    act,
    refresh: (id?: string) => store.refresh(id),
    statuses: () => store.statuses(),
    start: () => store.start(),
    stop: () => store.stop(),
    hub: store.hub,
  };
}
