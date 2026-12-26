import { workspace, type CanaryPack } from "./pack.ts";

const pad = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
const time = (d: Date) => pad(d.getHours()) + ":" + pad(d.getMinutes());

/** Git supplies NUL-separated hash, committer timestamp and subject triples. */
export function checkout(log: string, now = new Date(), extra: CanaryPack[] = []) {
  const fields = log.split("\0");
  if (fields.pop() !== "" || fields.length % 3) throw new Error("Invalid checkout log");
  const entries = [];
  for (let i = 0; i < fields.length; i += 3) {
    const hash = fields[i];
    const date = new Date(Number(fields[i + 1]) * 1000);
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash) || !Number.isFinite(date.getTime())) {
      throw new Error("Invalid checkout record");
    }
    const title = fields[i + 2].replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "").trim();
    entries.push({
      id: hash.slice(0, 12), group: day(date), title: title.slice(0, 240) || "Untitled commit",
      note: time(date) + " · " + hash.slice(0, 12), detail: hash, detailNote: i === 0 ? "HEAD" : "Commit SHA",
    });
  }
  const pack = {
    id: "commits", name: "Commits", icon: "branch", layout: "timeline", shortcut: "c",
    about: "Recent commits on the checked-out revision, grouped by local date.",
    summary: entries.length + (entries.length === 1 ? " commit" : " commits") + " · Snapshot at " + time(now),
    entries,
  } satisfies CanaryPack;
  return workspace("Local checkout", [...extra, pack], views => {
    const agents = views.get("packs agents");
    const active = agents?.sections.flatMap(s => s.rows).slice(0, 6) ?? [];
    const groups = views.get("packs commits")!.sections;
    const today = groups.find(g => g.title === day(now))?.rows ?? [];
    const more = { title: "Browse commits", command: "packs commits", note: pack.summary };
    return [
      { command: "now", title: "Right now", layout: "overview", summary: "Local checkout · " + day(now) + " at " + time(now),
        sections: [
          ...(agents ? [{ title: "Agents in Rex", rows: [...active, { title: "Open Agents", note: agents.summary, command: agents.command }] }] : []),
          { title: "At HEAD", rows: groups[0]?.rows.slice(0, 1) ?? [] },
          { title: "History", rows: [more] },
          { title: "Previously", rows: groups.flatMap(g => g.rows).slice(1, 6) },
        ] },
      { command: "today", title: "Today", layout: "overview", summary: day(now) + " · Local checkout",
        sections: [
          { title: "Committed today", rows: today.length ? today : [{ title: "No commits today", note: "In this snapshot" }] },
          { title: "History", rows: [more] },
        ] },
    ];
  });
}
