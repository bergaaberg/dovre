/**
 * Project a GitHubSnapshot into `#645` PackContribution[] entries for Now/Today.
 */
import type { ActivityItem, AgendaItem, AttentionItem, PackContribution } from "../projections.ts";
import type { GitHubSnapshot } from "./types.ts";

function recordId(repo: string, number: number, multiRepo: boolean): string {
  if (!multiRepo) return String(number);
  return `${repo.split("/").pop()!.replace(/[^a-zA-Z0-9-]/g, "-")}-${number}`;
}

function parseTimestamp(iso: string, fallback: number): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : fallback;
}

export function githubContributions(
  snapshot: GitHubSnapshot,
  opts?: { viewer?: string },
): PackContribution[] {
  const multiRepo = snapshot.repos.length > 1;
  const failed = snapshot.repos.filter((r) => r.state !== "ok" && r.state !== "empty");
  const stale = failed.length > 0;
  const staleNote = stale
    ? failed.map((r) => `${r.repo} (${r.state})`).join(", ")
    : undefined;

  const attention: AttentionItem[] = [];
  const agenda: AgendaItem[] = [];
  const activity: ActivityItem[] = [];

  for (const repo of snapshot.repos) {
    for (const pull of repo.pulls) {
      const id = recordId(pull.repo, pull.number, multiRepo);
      const command = `packs prs show ${id}`;
      const ts = parseTimestamp(pull.updatedAt, snapshot.at);
      if (pull.checks === "failing") {
        attention.push({
          id: `ci-${id}`,
          dedupeKey: `pr-${pull.repo}#${pull.number}`,
          kind: "failed_checks",
          title: pull.title,
          note: `${pull.repo} #${pull.number} · failing checks`,
          timestamp: ts,
          command,
          icon: "alert",
        });
      } else if (pull.reviewRequested) {
        attention.push({
          id: `rev-${id}`,
          dedupeKey: `pr-${pull.repo}#${pull.number}`,
          kind: "review_requested",
          title: pull.title,
          note: `${pull.repo} #${pull.number} · review requested`,
          timestamp: ts,
          command,
          icon: "pr",
        });
      }
      activity.push({
        id: `pr-act-${id}`,
        title: `PR updated: ${pull.title}`,
        note: `${pull.repo} #${pull.number} · ${pull.checks}`,
        timestamp: ts,
        command,
        icon: "pr",
      });
    }
    for (const issue of repo.issues) {
      const id = recordId(issue.repo, issue.number, multiRepo);
      const command = `packs issues show ${id}`;
      agenda.push({
        id: `iss-${id}`,
        title: issue.title,
        note: `${issue.repo} #${issue.number}`,
        dueAt: snapshot.at,
        command,
        icon: "tasks",
      });
    }
  }

  return [{
    packId: "github",
    packName: "GitHub",
    stale,
    ...(staleNote ? { staleNote } : {}),
    ...(opts?.viewer ? { viewer: opts.viewer } : {}),
    attention,
    agenda,
    activity,
  }];
}
