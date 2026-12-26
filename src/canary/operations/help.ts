import type { OperationSpec } from "./types.ts";

/** Format the usage signature for one operation (for help and completion hints). */
export function formatOperationUsage(op: OperationSpec): string {
  const parts = ["dovre", op.command];
  for (const p of op.params ?? []) {
    if (p.flag) {
      const expr = `${p.flag} <${p.name}>`;
      parts.push(p.optional ? `[${expr}]` : expr);
    } else {
      parts.push(p.optional ? `[<${p.name}>]` : `<${p.name}>`);
    }
  }
  return parts.join(" ");
}

/** Generate help view sections straight from the workspace's OperationSpec[]. */
export function helpSections(ops: readonly OperationSpec[]) {
  const readOps = ops.filter((op) => !op.mutates);
  const packOps = readOps.filter((op) => op.pack && (op.params?.length ?? 0) > 0);
  const navOps = readOps.filter((op) => (op.params?.length ?? 0) === 0);
  const writeOps = ops.filter((op) => op.mutates);
  const sections: { title: string; rows: { title: string; note: string; command?: string }[] }[] = [
    {
      title: "Pack commands",
      rows: packOps.map((op) => ({
        title: formatOperationUsage(op),
        note: (op.params ?? []).map((p) => p.help).join(" · ") || op.summary,
      })),
    },
    {
      title: "Available commands",
      rows: navOps.map((op) => ({
        title: `dovre ${op.command}`,
        note: op.title,
        command: op.command,
      })),
    },
  ];
  if (writeOps.length > 0) {
    sections.push({
      title: "Confirmed actions (browser only)",
      rows: writeOps.map((op) => ({
        title: formatOperationUsage(op),
        note: `${op.title} · Requires confirmation`,
      })),
    });
  }
  return sections;
}

/** Base completion list derived from OperationSpec[] (no record IDs). */
export function completionSeed(ops: readonly OperationSpec[]): string[] {
  const seen = new Set<string>();
  for (const op of ops) {
    if (op.mutates) continue;
    const params = op.params ?? [];
    if (params.length === 0 || params.every((p) => p.optional)) seen.add(op.command);
    for (const p of params) {
      if (p.flag) seen.add(`${op.command} ${p.flag} `);
    }
  }
  return [...seen];
}

/**
 * Parse a canonical `packs <id> list [--limit N]` command for `viewFor`.
 * Used strictly on already-validated canonical commands from the engine.
 */
export function parseCanonicalList(
  command: string,
  ops?: readonly OperationSpec[],
): { packCommand: string; limit?: number } | undefined {
  const words = command.split(" ");
  if (words[0] !== "packs" || words.length < 3 || words[2] !== "list") return undefined;
  const packCommand = `${words[0]} ${words[1]}`;
  if (ops && !ops.some((op) => op.command === `${packCommand} list` && !op.mutates)) {
    return undefined;
  }
  if (words.length === 3) return { packCommand };
  if (words.length === 5 && words[3] === "--limit") {
    const raw = words[4];
    if (!/^(?:[1-9][0-9]?|100)$/.test(raw)) return undefined;
    return { packCommand, limit: Number(raw) };
  }
  return undefined;
}

/** Pure JS completion fallback for unit tests that inject a stub resolver function. */
export function completeFallback(ops: readonly OperationSpec[], rawPrefix: string): string[] {
  const cleaned = rawPrefix.trimStart().replace(/^dovre\s+/, "").replace(/\s+/g, " ");
  const seed = completionSeed(ops);
  return seed.filter((c) => c.startsWith(cleaned) && c !== cleaned).slice(0, 30);
}
