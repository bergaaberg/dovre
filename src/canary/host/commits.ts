/**
 * Local Git commit timeline pack extracted from `src/canary/host/build.ts` (#672).
 */
import type { CanaryPack, Entry } from "../pack.ts";

export function commitsPack(log: string, repoLabel: string): CanaryPack {
  const fields = log ? log.split("\0") : [""];
  const entries: Entry[] = [];
  if (fields.pop() === "" && fields.length % 3 === 0) {
    for (let i = 0; i < fields.length; i += 3) {
      const hash = fields[i];
      const date = new Date(Number(fields[i + 1]) * 1000);
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash) || !Number.isFinite(date.getTime())) continue;
      const day = date.toISOString().slice(0, 10);
      const title = fields[i + 2].replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "").trim();
      entries.push({
        id: hash.slice(0, 12),
        group: day,
        title: title.slice(0, 240) || "Untitled commit",
        note: `${repoLabel} · ${hash.slice(0, 12)}`,
        detail: hash,
        detailNote: i === 0 ? "HEAD" : "Commit SHA",
      });
    }
  }
  return {
    id: "commits",
    name: "Commits",
    icon: "branch",
    layout: "timeline",
    shortcut: "c",
    about: `Recent commits for active checkout ${repoLabel}.`,
    summary: entries.length ? `${entries.length} commit${entries.length === 1 ? "" : "s"} · ${repoLabel}` : `No commits · ${repoLabel}`,
    entries,
  };
}
