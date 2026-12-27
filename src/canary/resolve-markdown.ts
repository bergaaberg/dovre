/** Typed TSV codec for the Rust/Wasm MARKDOWN mode (#715). */

export type MarkdownSpanKind = "text" | "code" | "strong" | "em" | "link";

export type MarkdownSpan = {
  kind: MarkdownSpanKind;
  text: string;
  href?: string;
};

export type MarkdownListItem = {
  checked: "none" | "todo" | "done";
  spans: MarkdownSpan[];
};

export type MarkdownBlock =
  | { kind: "h"; level: 1 | 2 | 3; spans: MarkdownSpan[] }
  | { kind: "p" | "quote"; spans: MarkdownSpan[] }
  | { kind: "code"; lang: string; lines: string[] }
  | { kind: "list"; ordered: boolean; items: MarkdownListItem[] };

export type ParsedMarkdown = {
  blocks: MarkdownBlock[];
};

export function encodeMarkdownPayload(rawMarkdown: string): string {
  return `MARKDOWN\n${rawMarkdown}`;
}

export function parseMarkdownOutput(raw: string): ParsedMarkdown {
  const blocks: MarkdownBlock[] = [];
  if (!raw) return { blocks };

  for (const line of raw.split("\n")) {
    if (line.startsWith("BLK\t")) {
      const p = line.split("\t");
      const kind = p[2];
      const meta = p[3] ?? "";
      if (kind === "h") {
        const level = meta === "1" ? 1 : meta === "2" ? 2 : 3;
        blocks.push({ kind: "h", level, spans: [] });
      } else if (kind === "quote") {
        blocks.push({ kind: "quote", spans: [] });
      } else if (kind === "code") {
        blocks.push({ kind: "code", lang: meta, lines: [] });
      } else if (kind === "list") {
        blocks.push({ kind: "list", ordered: meta === "ol", items: [] });
      } else {
        blocks.push({ kind: "p", spans: [] });
      }
    } else if (line.startsWith("CODE\t")) {
      // Preserve literal tabs in code lines by splitting only the first 2 columns.
      const secondTab = line.indexOf("\t", 5);
      if (secondTab === -1) continue;
      const idx = Number(line.slice(5, secondTab));
      const blk = blocks[idx];
      if (blk?.kind === "code") blk.lines.push(line.slice(secondTab + 1));
    } else if (line.startsWith("ITEM\t")) {
      const p = line.split("\t");
      const idx = Number(p[1]);
      const blk = blocks[idx];
      if (blk?.kind === "list") {
        const checked = p[3] === "done" ? "done" : p[3] === "todo" ? "todo" : "none";
        blk.items.push({ checked, spans: [] });
      }
    } else if (line.startsWith("SPAN\t")) {
      // Preserve trailing text by splitting only the first 5 tab columns.
      let pos = 0;
      const fields: string[] = [];
      for (let i = 0; i < 5; i++) {
        const next = line.indexOf("\t", pos);
        if (next === -1) break;
        fields.push(line.slice(pos, next));
        pos = next + 1;
      }
      if (fields.length < 5) continue;
      const bidx = Number(fields[1]);
      const itemStr = fields[2];
      const kind = fields[3] as MarkdownSpanKind;
      const href = fields[4];
      const text = line.slice(pos);
      const span: MarkdownSpan = href ? { kind, text, href } : { kind, text };
      const blk = blocks[bidx];
      if (!blk) continue;
      if (blk.kind === "list" && itemStr !== "") {
        const item = blk.items[Number(itemStr)];
        if (item) item.spans.push(span);
      } else if (blk.kind === "h" || blk.kind === "p" || blk.kind === "quote") {
        blk.spans.push(span);
      }
    }
  }

  return { blocks };
}
