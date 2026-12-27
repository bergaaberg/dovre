/**
 * Unified MCP projection over `OperationSpec[]` and `CanaryPack` (#685).
 * Enforces the 1C invariant: `mutates: true` operations are never exposed or
 * executed as direct MCP write tools.
 */
import { plain } from "../model.ts";
import type { OperationSpec, ParamSpec } from "../operations.ts";
import { viewFor, type Workspace } from "../pack.ts";
import type { CommandEngine } from "../resolve.ts";
import { searchCanaryWorkspace } from "./search.ts";
import type { CanaryMcpResult, CanaryMcpTool } from "./types.ts";

const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,60}$/;

/** Convert an `OperationSpec.id` into a stable MCP tool name (e.g. `pack.tasks.list` -> `dovre_tasks_list`). */
export function toolNameForOp(op: OperationSpec): string {
  const base = op.id
    .replace(/^core\./, "")
    .replace(/^pack\./, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  const full = `dovre_${base}`;
  return full.slice(0, 61);
}

function paramToSchema(p: ParamSpec): Record<string, unknown> {
  if (p.kind === "int") {
    return {
      type: "integer",
      description: p.help,
      ...(p.min !== undefined ? { minimum: p.min } : {}),
      ...(p.max !== undefined ? { maximum: p.max } : {}),
    };
  }
  if (p.kind === "enum") {
    return {
      type: "string",
      description: p.help,
      ...(p.values?.length ? { enum: [...p.values] } : {}),
    };
  }
  return {
    type: "string",
    description: p.help,
  };
}

function opToTool(op: OperationSpec): CanaryMcpTool | undefined {
  if (op.mutates || op.id === "core.help") return undefined;
  const name = toolNameForOp(op);
  if (!TOOL_NAME_RE.test(name)) return undefined;
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const p of op.params ?? []) {
    properties[p.name] = paramToSchema(p);
    if (!p.optional) required.push(p.name);
  }
  return {
    name,
    description: `${op.title}: ${op.summary}`.slice(0, 240),
    readOnly: true,
    inputSchema: {
      type: "object",
      properties,
      ...(required.length ? { required } : {}),
    },
  };
}

/** List all read-only MCP tools projected from a canary workspace. */
export function listCanaryMcpTools(views: Workspace): CanaryMcpTool[] {
  const tools: CanaryMcpTool[] = [
    {
      name: "dovre_orient",
      description: "Compact workspace orientation: label, Now, Today, Needs, and active packs.",
      readOnly: true,
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "dovre_search",
      description: "Search across all visible packs, records, and task/agent details.",
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keywords" },
          limit: { type: "integer", description: "Max results (1-50)", minimum: 1, maximum: 50 },
        },
        required: ["query"],
      },
    },
  ];
  const seen = new Set(tools.map((t) => t.name));
  for (const op of views.operations) {
    const tool = opToTool(op);
    if (!tool || seen.has(tool.name)) continue;
    seen.add(tool.name);
    tools.push(tool);
  }
  return tools;
}

function buildCommand(op: OperationSpec, args: Record<string, unknown>): string {
  const parts = [op.command];
  for (const p of op.params ?? []) {
    const raw = args[p.name];
    if (raw === undefined || raw === null || raw === "") continue;
    const val = String(raw).trim();
    if (p.flag) parts.push(p.flag, val);
    else parts.push(val);
  }
  return parts.join(" ");
}

/** Execute a read-only MCP tool through the Rust/WASM `CommandEngine`. */
export function callCanaryMcpTool(
  views: Workspace,
  engine: CommandEngine,
  name: string,
  args: Record<string, unknown> = {},
): CanaryMcpResult {
  if (name === "dovre_orient") {
    const now = views.get("now");
    const today = views.get("today");
    const needs = views.get("needs");
    const packs = views.get("packs")?.sections[0]?.rows.map((r) => ({ title: r.title, summary: r.note })) ?? [];
    const data = {
      label: views.label,
      now: now ? { title: now.title, summary: now.summary } : undefined,
      today: today ? { title: today.title, summary: today.summary } : undefined,
      needs: needs ? { title: needs.title, summary: needs.summary } : undefined,
      packs,
    };
    const lines = [
      `Dovre · ${views.label}`,
      now ? `Now: ${now.summary}` : "",
      today ? `Today: ${today.summary}` : "",
      needs ? `Needs: ${needs.summary}` : "",
      `Packs: ${packs.map((p) => `${p.title} (${p.summary})`).join(", ")}`,
    ].filter(Boolean);
    return { ok: true, text: lines.join("\n"), data };
  }

  if (name === "dovre_search") {
    const query = typeof args.query === "string" ? args.query : "";
    const limit = typeof args.limit === "number" ? args.limit : 20;
    const hits = searchCanaryWorkspace(views, query, limit, engine);
    const text = hits.length
      ? hits.map((h) => `${h.title} · ${h.command}\n  ${h.snippet}`).join("\n")
      : "No matching records.";
    return { ok: true, text, data: { hits } };
  }

  const op = views.operations.find((o) => toolNameForOp(o) === name);
  if (!op) {
    return { ok: false, code: "unknown_tool", message: `Unknown MCP tool "${name}".` };
  }
  if (op.mutates) {
    return { ok: false, code: "write_requires_confirm", message: "Write operations require browser confirmation." };
  }
  const cmd = buildCommand(op, args);
  const resolved = engine.resolve(views.operations, cmd);
  if (!resolved.ok) {
    return { ok: false, code: resolved.code, message: resolved.message };
  }
  const view = viewFor(views, resolved.command);
  if (!view) {
    return { ok: false, code: "unknown_command", message: "Record or view not found." };
  }
  return { ok: true, text: plain(view), data: view };
}
