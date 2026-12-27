/** Typed TSV codec for the Rust/Wasm LOGS analyzer (#720). */

export type LogLevel = "error" | "warn" | "info" | "debug";

export type LogCluster = {
  count: number;
  firstLine: number;
  signature: string;
};

export type LogEntry = {
  lineNum: number;
  level: LogLevel;
  frames: number;
  location?: string;
  text: string;
};

export type LogAnalysis = {
  totalLines: number;
  errors: number;
  warns: number;
  infos: number;
  uniqueErrors: number;
  topErrors: LogCluster[];
  entries: LogEntry[];
};

export function encodeLogsPayload(rawLogs: string, maxEntries = 200): string {
  const cap = Math.min(500, Math.max(1, Math.floor(maxEntries)));
  return `LOGS\n${cap}\n${rawLogs}`;
}

export function parseLogsOutput(raw: string): LogAnalysis {
  const out: LogAnalysis = {
    totalLines: 0,
    errors: 0,
    warns: 0,
    infos: 0,
    uniqueErrors: 0,
    topErrors: [],
    entries: [],
  };
  if (!raw) return out;

  for (const line of raw.split("\n")) {
    if (line.startsWith("SUMMARY\t")) {
      const p = line.split("\t");
      out.totalLines = Number(p[1]) || 0;
      out.errors = Number(p[2]) || 0;
      out.warns = Number(p[3]) || 0;
      out.infos = Number(p[4]) || 0;
      out.uniqueErrors = Number(p[5]) || 0;
    } else if (line.startsWith("TOP\t")) {
      const p = line.split("\t");
      if (p.length >= 4) {
        out.topErrors.push({
          count: Number(p[1]) || 0,
          firstLine: Number(p[2]) || 0,
          signature: p.slice(3).join("\t"),
        });
      }
    } else if (line.startsWith("ENTRY\t")) {
      // Split only 5 header columns to preserve literal tabs in log lines.
      let pos = 0;
      const fields: string[] = [];
      for (let i = 0; i < 5; i++) {
        const next = line.indexOf("\t", pos);
        if (next === -1) break;
        fields.push(line.slice(pos, next));
        pos = next + 1;
      }
      if (fields.length < 5) continue;
      const level = (fields[2] === "error" || fields[2] === "warn" || fields[2] === "debug" ? fields[2] : "info") as LogLevel;
      const location = fields[4] || undefined;
      out.entries.push({
        lineNum: Number(fields[1]) || 0,
        level,
        frames: Number(fields[3]) || 0,
        ...(location ? { location } : {}),
        text: line.slice(pos),
      });
    }
  }
  return out;
}
