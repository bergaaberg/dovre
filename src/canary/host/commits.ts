/**
 * Local Git or GitHub commit timeline pack extracted from `src/canary/host/build.ts` (#672, #720).
 */
import type { Pack, Entry, OpenedView, View } from "../pack.ts";

const SHA_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const MAX_COMMIT_DIFF = 15_000;

export function commitsPack(
  log: string,
  repoLabel: string,
  loadCommitDiff?: (sha: string) => Promise<string | undefined>,
  /** The latest read failed, so an empty list says nothing about the repo. */
  failed = false,
): Pack {
  const fields = log ? log.split("\0") : [""];
  const entries: Entry[] = [];
  const fullShaById = new Map<string, string>();
  if (fields.pop() === "" && fields.length % 3 === 0) {
    for (let i = 0; i < fields.length; i += 3) {
      const hash = fields[i];
      const date = new Date(Number(fields[i + 1]) * 1000);
      if (!SHA_RE.test(hash) || !Number.isFinite(date.getTime())) continue;
      const id = hash.slice(0, 12);
      const day = date.toISOString().slice(0, 10);
      const title = fields[i + 2].replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "").trim();
      fullShaById.set(id, hash);
      entries.push({
        id,
        group: day,
        title: title.slice(0, 240) || "Untitled commit",
        note: `${repoLabel} · ${id}`,
        detail: hash,
        detailNote: i === 0 ? "HEAD" : "Commit SHA",
      });
    }
  }
  const loadView = loadCommitDiff
    ? async (command: string, base: View): Promise<OpenedView | undefined> => {
        const m = /^packs commits show ([a-f0-9]{12})$/.exec(command);
        if (!m) return undefined;
        const sha = fullShaById.get(m[1]!);
        if (!sha) return undefined;
        const rawDiff = await loadCommitDiff(sha);
        if (!rawDiff) return undefined;
        const cleanDiff = rawDiff
          .replace(/\r\n/g, "\n")
          .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "")
          .slice(0, MAX_COMMIT_DIFF);
        if (!cleanDiff.trim()) return undefined;
        return {
          view: {
            ...base,
            blocks: [
              ...(base.blocks ?? []),
              {
                kind: "surface",
                id: `commit-${m[1]}-diff`,
                mount: "diff",
                title: "Commit diff",
                fallback: cleanDiff,
              },
            ],
          },
        };
      }
    : undefined;

  return {
    id: "commits",
    name: "Commits",
    icon: "branch",
    layout: "timeline",
    shortcut: "c",
    about: `Recent commits for active checkout ${repoLabel}.`,
    summary: entries.length
      ? `${entries.length} commit${entries.length === 1 ? "" : "s"} · ${repoLabel}${failed ? " · Stale" : ""}`
      : `${failed ? "Commits couldn't be read" : "No commits"} · ${repoLabel}`,
    entries,
    ...(loadView ? { loadView } : {}),
  };
}
