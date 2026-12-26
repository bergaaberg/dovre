/**
 * Single serializable operation schema for the canary command engine (#642).
 *
 * Rust (`resolve.rs`) consumes this schema for parsing, typed validation,
 * canonical command formatting, and Tab completion. The host uses the same
 * descriptors to generate help, completion seeds, and fallback routes.
 * Record IDs are never embedded in the operation schema.
 */

export type ParamKind = "id" | "int" | "enum" | "token";

export type ParamSpec = {
  name: string;
  kind: ParamKind;
  /** When set, passed as `--flag <value>` instead of positionally. */
  flag?: string;
  optional?: boolean;
  min?: number;
  max?: number;
  values?: string[];
  help: string;
};

export type OperationSpec = {
  id: string;
  /** Canonical command words (no leading `dovre`, no argument placeholders). */
  command: string;
  title: string;
  summary: string;
  pack?: string;
  /** 1C write marker: never executed on GET/Terminal read. */
  mutates?: boolean;
  params?: ParamSpec[];
};

export type ResolveErrorCode =
  | "empty"
  | "too_long"
  | "multiline"
  | "unknown_command"
  | "invalid_arg"
  | "write_requires_confirm";

export type ResolveOk = {
  ok: true;
  op: OperationSpec;
  command: string;
  args: Record<string, string>;
};

export type ResolveErr = {
  ok: false;
  code: ResolveErrorCode;
  message: string;
};

export type ResolveResult = ResolveOk | ResolveErr;

export type PackSummary = { id: string; name: string; about: string };
export type HomeViewSummary = { command: string; title: string; summary: string };

const CMD_RE = /^[a-z][a-z0-9-]*(?: [a-z0-9-]+)*$/;
const NAME_RE = /^[a-z][a-z0-9_-]*$/;
const FLAG_RE = /^--[a-z][a-z0-9-]*$/;

function validateParam(param: ParamSpec, opId: string): void {
  if (!NAME_RE.test(param.name)) throw new Error(`Invalid param name "${param.name}" in ${opId}`);
  if (param.flag !== undefined && !FLAG_RE.test(param.flag)) {
    throw new Error(`Invalid flag "${param.flag}" in ${opId}`);
  }
  if (param.kind === "int") {
    if (param.min !== undefined && (!Number.isInteger(param.min) || param.min < 0)) {
      throw new Error(`Invalid min in ${opId}.${param.name}`);
    }
    if (param.max !== undefined && (!Number.isInteger(param.max) || param.max < (param.min ?? 0))) {
      throw new Error(`Invalid max in ${opId}.${param.name}`);
    }
  }
  if (param.kind === "enum") {
    if (!param.values?.length || param.values.some((v) => !/^[a-zA-Z0-9._-]+$/.test(v))) {
      throw new Error(`Invalid enum values in ${opId}.${param.name}`);
    }
  }
}

export function validateOperations(ops: readonly OperationSpec[]): OperationSpec[] {
  const seenIds = new Set<string>();
  const seenCommands = new Set<string>();
  return ops.map((op) => {
    if (!op.id || seenIds.has(op.id)) throw new Error(`Invalid or duplicate operation id "${op.id}"`);
    if (!CMD_RE.test(op.command) || seenCommands.has(op.command)) {
      throw new Error(`Invalid or duplicate operation command "${op.command}"`);
    }
    seenIds.add(op.id);
    seenCommands.add(op.command);
    for (const p of op.params ?? []) validateParam(p, op.id);
    return op;
  });
}

/** Build the workspace's canonical read operations without embedding any record IDs. */
export function buildOperations(
  packs: readonly PackSummary[],
  homeViews: readonly HomeViewSummary[],
  extraOps: readonly OperationSpec[] = [],
): OperationSpec[] {
  const ops: OperationSpec[] = [];
  for (const v of homeViews) {
    ops.push({
      id: `core.${v.command.replaceAll(" ", ".")}`,
      command: v.command,
      title: v.title,
      summary: v.summary,
    });
  }
  ops.push({
    id: "core.packs",
    command: "packs",
    title: "Packs",
    summary: "Explore the workspace",
  });
  for (const p of packs) {
    const base = `packs ${p.id}`;
    ops.push(
      {
        id: `pack.${p.id}.view`,
        command: base,
        title: p.name,
        summary: p.about,
        pack: p.id,
      },
      {
        id: `pack.${p.id}.info`,
        command: `packs info ${p.id}`,
        title: p.name,
        summary: p.about,
        pack: p.id,
      },
      {
        id: `pack.${p.id}.show`,
        command: `${base} show`,
        title: `${p.name} record`,
        summary: `Open one ${p.name} record by ID`,
        pack: p.id,
        params: [{ name: "id", kind: "id", help: "Record ID" }],
      },
      {
        id: `pack.${p.id}.list`,
        command: `${base} list`,
        title: `${p.name} list`,
        summary: `List ${p.name} records with an optional limit`,
        pack: p.id,
        params: [
          {
            name: "limit",
            kind: "int",
            flag: "--limit",
            optional: true,
            min: 1,
            max: 100,
            help: "Max records (1-100)",
          },
        ],
      },
    );
  }
  ops.push({
    id: "core.help",
    command: "help",
    title: "Commands",
    summary: "The dovre prefix is optional.",
  });
  for (const extra of extraOps) ops.push(extra);
  return validateOperations(ops);
}

function serializeParam(p: ParamSpec): string {
  const constraint =
    p.kind === "int" && (p.min !== undefined || p.max !== undefined)
      ? `${p.min ?? 0}..${p.max ?? 100}`
      : p.kind === "enum" && p.values
        ? p.values.join("|")
        : "";
  if (p.flag) {
    const req = p.optional ? "opt" : "req";
    return constraint
      ? `flag:${p.flag}:${p.name}:${p.kind}:${constraint}:${req}`
      : `flag:${p.flag}:${p.name}:${p.kind}::${req}`;
  }
  return constraint ? `pos:${p.name}:${p.kind}:${constraint}` : `pos:${p.name}:${p.kind}`;
}

/**
 * Compact tab-delimited operation table sent to Rust (`resolve.rs`).
 * Contains only route schemas and param constraints — never record IDs.
 */
export function serializeOperations(ops: readonly OperationSpec[]): string {
  return ops
    .map((op) => {
      const mode = op.mutates ? "W" : "R";
      const params = (op.params ?? []).map(serializeParam).join(",");
      return `OP\t${op.id}\t${op.command}\t${mode}\t${params}`;
    })
    .join("\n");
}

/** Backward-compatible route strings derived from OperationSpec[]. */
export function routesFromOperations(ops: readonly OperationSpec[]): string[] {
  const out: string[] = [];
  for (const op of ops) {
    if (op.mutates) continue;
    const params = op.params ?? [];
    if (params.length === 0) {
      out.push(op.command);
      continue;
    }
    const pos = params.filter((p) => !p.flag);
    const flags = params.filter((p) => !!p.flag);
    const base = [op.command, ...pos.map((p) => `<${p.name}>`)].join(" ");
    if (flags.every((f) => f.optional)) out.push(base);
    for (const f of flags) {
      out.push(`${base} ${f.flag} <${f.name}>`);
    }
  }
  return out;
}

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

/** Synthesize minimal OperationSpecs from legacy route strings (for backwards-compat calls). */
export function operationsFromRoutes(routes: readonly string[]): OperationSpec[] {
  const ops: OperationSpec[] = [];
  const byCommand = new Map<string, OperationSpec>();
  for (let i = 0; i < routes.length; i++) {
    const tokens = routes[i].split(/\s+/).filter(Boolean);
    const cmdTokens: string[] = [];
    const params: ParamSpec[] = [];
    let j = 0;
    while (j < tokens.length && !tokens[j].startsWith("<") && !tokens[j].startsWith("--")) {
      cmdTokens.push(tokens[j]);
      j++;
    }
    const command = cmdTokens.join(" ");
    if (!command) continue;
    while (j < tokens.length) {
      const tok = tokens[j];
      if (tok.startsWith("--") && tokens[j + 1]?.startsWith("<")) {
        const name = tokens[j + 1].slice(1, -1);
        params.push({
          name,
          kind: name === "limit" ? "int" : "token",
          flag: tok,
          optional: true,
          ...(name === "limit" ? { min: 1, max: 100 } : {}),
          help: name,
        });
        j += 2;
      } else if (tok.startsWith("<") && tok.endsWith(">")) {
        const name = tok.slice(1, -1);
        params.push({ name, kind: "id", help: name });
        j++;
      } else {
        j++;
      }
    }
    const existing = byCommand.get(command);
    if (existing) {
      const merged = [...(existing.params ?? [])];
      for (const p of params) {
        if (!merged.some((m) => m.name === p.name && m.flag === p.flag)) merged.push(p);
      }
      if (merged.length > 0) existing.params = merged;
    } else {
      const op: OperationSpec = {
        id: `route.${i}`,
        command,
        title: command,
        summary: "",
        ...(params.length > 0 ? { params } : {}),
      };
      byCommand.set(command, op);
      ops.push(op);
    }
  }
  return ops;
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
