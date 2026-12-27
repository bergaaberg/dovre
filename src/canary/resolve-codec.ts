/** Typed TSV codecs for core Rust/Wasm SEARCH and RANK modes (#725). */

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
