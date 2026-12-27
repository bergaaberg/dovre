import type { HomeViewSummary, OperationSpec, PackSummary, ParamSpec } from "./types.ts";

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
      { id: `pack.${p.id}.view`, command: base, title: p.name, summary: p.about, pack: p.id },
      { id: `pack.${p.id}.info`, command: `packs info ${p.id}`, title: p.name, summary: p.about, pack: p.id },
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
        params: [{
          name: "limit",
          kind: "int",
          flag: "--limit",
          optional: true,
          min: 1,
          max: 100,
          help: "Max records (1-100)",
        }],
      },
    );
  }
  ops.push({
    id: "core.help",
    command: "help",
    title: "Commands",
    summary: "The dovre prefix is optional.",
  });
  validateOperations(extraOps);
  const overrideableList = new Set(packs.map((p) => `packs ${p.id} list`));
  for (const extra of extraOps) {
    if (overrideableList.has(extra.command)) {
      const idx = ops.findIndex((op) => op.command === extra.command);
      if (idx >= 0) {
        ops[idx] = extra;
        overrideableList.delete(extra.command);
        continue;
      }
    }
    ops.push(extra);
  }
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
    for (const f of flags) out.push(`${base} ${f.flag} <${f.name}>`);
  }
  return out;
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
        params.push({ name: tok.slice(1, -1), kind: "id", help: tok.slice(1, -1) });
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
