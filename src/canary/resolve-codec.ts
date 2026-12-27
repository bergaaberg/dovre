/** Typed TSV codecs for the Rust/Wasm SEARCH, RANK, and DIFF modes (#713). */

export type SearchDoc = {
  pack?: string;
  layout?: string;
  command: string;
  title: string;
  summary: string;
  snippets: readonly string[];
};

export type SearchHit = {
  index: number;
  score: number;
  snippet: string;
};

export type RankGroup = "attention" | "agenda" | "activity";

export type RankItem = {
  id: string;
  kind?: string;
  priority?: number;
  timestamp: number;
  dedupeKey?: string;
  viewer?: string;
};

export type RankOptions = {
  group: RankGroup;
  viewer?: string;
  limit?: number;
  allowedKinds?: readonly string[];
};

export type RankedRef = {
  index: number;
  dedupeKey: string;
};

export type DiffLineKind = "hunk" | "add" | "del" | "ctx";

export type DiffLine = {
  fileIndex: number;
  kind: DiffLineKind;
  oldLine?: number;
  newLine?: number;
  markStart?: number;
  markEnd?: number;
  text: string;
};

export type DiffFileSummary = {
  path: string;
  added: number;
  removed: number;
  hunks: number;
  binary: boolean;
};

export type ParsedDiff = {
  files: DiffFileSummary[];
  lines: DiffLine[];
  totalAdded: number;
  totalRemoved: number;
  truncated: boolean;
};

function cleanField(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/[\r\n\t\x1f]+/g, " ").trim();
}

export function encodeSearchPayload(
  docs: readonly SearchDoc[],
  query: string,
  limit = 20,
): string {
  const cap = Math.min(50, Math.max(1, Math.floor(limit)));
  const lines = [`SEARCH`, `${cap}\t${cleanField(query)}`];
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i];
    const body = d.snippets.map(cleanField).filter(Boolean).join("\x1f");
    lines.push(
      `DOC\t${i}\t${cleanField(d.pack)}\t${cleanField(d.layout)}\t${cleanField(d.command)}\t${cleanField(d.title)}\t${cleanField(d.summary)}\t${body}`,
    );
  }
  return lines.join("\n");
}

export function parseSearchOutput(raw: string): SearchHit[] {
  if (!raw) return [];
  const hits: SearchHit[] = [];
  for (const line of raw.split("\n")) {
    if (!line.startsWith("HIT\t")) continue;
    const parts = line.split("\t");
    if (parts.length < 4) continue;
    const index = Number(parts[1]);
    const score = Number(parts[2]);
    if (!Number.isInteger(index) || !Number.isFinite(score)) continue;
    hits.push({ index, score, snippet: parts.slice(3).join("\t") });
  }
  return hits;
}

export function encodeRankPayload(
  items: readonly RankItem[],
  opts: RankOptions,
): string {
  const viewer = cleanField(opts.viewer).toLowerCase();
  const limit = opts.limit && opts.limit > 0 ? Math.floor(opts.limit) : 0;
  const allowed = opts.allowedKinds ? opts.allowedKinds.map(cleanField).filter(Boolean).join(",") : "*";
  const lines = [`RANK`, `${opts.group}\t${viewer}\t${limit}\t${allowed}`];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const prio = item.priority !== undefined && Number.isFinite(item.priority) ? Math.trunc(item.priority) : 100;
    const ts = Number.isFinite(item.timestamp) ? Math.trunc(item.timestamp) : 0;
    lines.push(
      `ITEM\t${i}\t${cleanField(item.kind)}\t${prio}\t${ts}\t${cleanField(item.id)}\t${cleanField(item.dedupeKey)}\t${cleanField(item.viewer)}`,
    );
  }
  return lines.join("\n");
}

export function parseRankOutput(raw: string): RankedRef[] {
  if (!raw) return [];
  const out: RankedRef[] = [];
  for (const line of raw.split("\n")) {
    if (!line.startsWith("OUT\t")) continue;
    const firstTab = line.indexOf("\t", 4);
    if (firstTab === -1) continue;
    const index = Number(line.slice(4, firstTab));
    if (!Number.isInteger(index)) continue;
    out.push({ index, dedupeKey: line.slice(firstTab + 1) });
  }
  return out;
}

export function encodeDiffPayload(rawDiff: string, maxLines = 200): string {
  const cap = Math.min(2000, Math.max(1, Math.floor(maxLines)));
  return `DIFF\n${cap}\n${rawDiff}`;
}

export function parseDiffOutput(raw: string): ParsedDiff {
  const result: ParsedDiff = { files: [], lines: [], totalAdded: 0, totalRemoved: 0, truncated: false };
  if (!raw) return result;
  for (const line of raw.split("\n")) {
    if (line.startsWith("SUMMARY\t")) {
      const p = line.split("\t");
      result.totalAdded = Number(p[2]) || 0;
      result.totalRemoved = Number(p[3]) || 0;
      result.truncated = p[4] === "1";
    } else if (line.startsWith("FILE\t")) {
      const p = line.split("\t");
      result.files.push({
        path: p[2] ?? "",
        added: Number(p[3]) || 0,
        removed: Number(p[4]) || 0,
        hunks: Number(p[5]) || 0,
        binary: p[6] === "1",
      });
    } else if (line.startsWith("LINE\t")) {
      // Preserve literal tabs in code text by splitting only the 7 header columns.
      let pos = 0;
      const fields: string[] = [];
      for (let i = 0; i < 7; i++) {
        const next = line.indexOf("\t", pos);
        if (next === -1) break;
        fields.push(line.slice(pos, next));
        pos = next + 1;
      }
      if (fields.length < 7) continue;
      const kind = fields[2] as DiffLineKind;
      const oldVal = fields[3] ? Number(fields[3]) : undefined;
      const newVal = fields[4] ? Number(fields[4]) : undefined;
      const markStart = fields[5] ? Number(fields[5]) : undefined;
      const markEnd = fields[6] ? Number(fields[6]) : undefined;
      result.lines.push({
        fileIndex: Number(fields[1]) || 0,
        kind,
        ...(oldVal !== undefined ? { oldLine: oldVal } : {}),
        ...(newVal !== undefined ? { newLine: newVal } : {}),
        ...(markStart !== undefined && markEnd !== undefined ? { markStart, markEnd } : {}),
        text: line.slice(pos),
      });
    }
  }
  return result;
}
