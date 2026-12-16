/**
 * Dovre's MCP server for the agent turns it starts (dovre#153): the packs' tools (`Pack.tools`),
 * over MCP's Streamable HTTP transport, answered as plain JSON (no stream: every call is one answer).
 *
 * Who can call: a turn or terminal Dovre started, while it runs. Each gets its own random token
 * (src/agents/runner.ts, src/packs/core/terminal/terms.ts; omp and agy through src/mcp-stdio.ts), and a
 * pack session (src/run.ts, #371) one for the session;
 * it isn't the launch token and opens nothing but POST /mcp. Answered before the sign-in check, so it's held tighter than a page:
 *  - local mode only, on a localhost Host (not PUBLIC_ORIGIN): a 404 otherwise, as if nothing were here;
 *  - no Origin header: a browser always sends one on a POST, an agent's MCP client doesn't;
 *  - the token of a running turn, compared in constant time; a turn that ended takes its token with it.
 * Permissions don't widen: the agent asks for each MCP tool as for any other, and a pack's tool
 * enforces its own limits. A pack's turn (#467) sees only its own tools and the others I granted it. Every call is logged (`mcp.call`: the tool and the repo, never the
 * arguments or what came back).
 */
import type { Hono } from "hono";
import { logAction } from "./actions/deploys.ts";
import type { D1 } from "./db.ts";
import { lookupsFrom, type PackLookup } from "./packs/registry.ts";
import type { Pack, PackContext, PackTool, ToolCall } from "./packs/types.ts";

import { checkMcpToken, MCP_TOKEN_PREFIX, type McpScopeName } from "./mcp-tokens.ts";
import { type CoreOrientDeps, coreOrientTools } from "./mcp-orient.ts";
import { MCP_VERSIONS } from "./mcp-stdio.ts";

export { MCP_VERSIONS };
const MAX_REQUEST = 256_000;
export const MAX_RESULT = 60_000;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,40}$/;

/** `scope`: a pack's turn (#467) sees only its own pack's tools and those named; `client`: an external local MCP client token (#595). */
type Turn = { id: string; repo: string; cwd: string; scope?: { pack: string; tools: string[] }; client?: { name: string; scope: McpScopeName } };
type McpOpts = {
  /** The packs shown now (on, available, not hidden). */
  shown: () => Pack[];
  ctxOf: (p: Pack) => PackContext;
  /** The running turn a token belongs to. */
  turnOf: (token: string) => Turn | undefined;
  hosted: boolean;
  /** A localhost Host (never PUBLIC_ORIGIN). */
  isLocal: (req: Request) => boolean;
  db: () => D1 | undefined;
  log: (line: string) => void;
  version?: string;
  /** Core orientation tools (`dovre_map`, `dovre_brief`, `dovre_next`), omitted in pack sessions. */
  orient?: CoreOrientDeps;
};

type Offered = { name: string; pack?: Pack; tool: PackTool; readonly: boolean };

/** Every tool the shown packs offer, by its MCP name; a pack whose `tools` throws offers none. */
export function offered(packs: Pack[], ctxOf: (p: Pack) => PackContext, log: (line: string) => void): Map<string, Offered> {
  const out = new Map<string, Offered>();
  for (const p of packs) {
    if (!p.tools) continue;
    let list: PackTool[];
    try {
      list = p.tools(ctxOf(p));
    } catch (e) {
      log(`mcp: ${p.manifest.id}'s tools: ${(e as Error)?.message ?? e}`);
      continue;
    }
    for (const t of list) {
      if (!TOOL_NAME.test(t.name)) continue;
      const name = `${p.manifest.id.replace(/-/g, "_")}_${t.name}`;
      if (!out.has(name)) out.set(name, { name, pack: p, tool: t, readonly: t.readOnly === true });
    }
  }
  // Its lookups too (Pack.lookups), read-only, unless a tool already has the name.
  for (const k of lookupsFrom(packs, ctxOf, (id, line) => log(`mcp: ${id}'s ${line}`))) {
    const name = k.kind.replace(/[-.]/g, "_");
    const pack = packs.find((p) => p.manifest.id === k.pack);
    if (!pack || !TOOL_NAME.test(name) || out.has(name)) continue;
    out.set(name, { name, pack, tool: toolOf(k), readonly: true });
  }
  return out;
}

/** A lookup as an agent's tool: its fields as string arguments, what it found as the answer. */
function toolOf(k: PackLookup): PackTool {
  return {
    name: k.kind.split(".").slice(1).join("_").replace(/-/g, "_"),
    description: `${k.when} (Read-only, from ${k.app}.)`,
    input: {
      type: "object",
      properties: Object.fromEntries(k.fields.map((f) => [f.name, { type: "string", description: f.about, maxLength: f.max }])),
      required: k.fields.filter((f) => f.required).map((f) => f.name),
    },
    run: async (args) => {
      const given = Object.fromEntries(k.fields.flatMap((f) => (typeof args[f.name] === "string" && args[f.name] ? [[f.name, (args[f.name] as string).slice(0, f.max)]] : [])));
      const missing = k.fields.find((f) => f.required && !given[f.name]);
      if (missing) return { text: `${missing.name} is needed.`, error: true };
      return k.run(given);
    },
  };
}

const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export function mountMcp(app: Hono<any>, o: McpOpts) {
  const notHere = () => new Response("Not found", { status: 404 });
  const guard = async (req: Request): Promise<Turn | Response> => {
    if (o.hosted || !o.isLocal(req)) return notHere();
    // A browser page (any site, this one too) sends an Origin on a POST; an agent's client doesn't.
    if (req.headers.get("origin") !== null) return new Response("Forbidden", { status: 403 });
    const m = /^Bearer\s+(\S{32,200})$/i.exec(req.headers.get("authorization") ?? "");
    const token = m?.[1];
    const turn = token ? o.turnOf(token) : undefined;
    if (turn) return turn;
    const db = o.db();
    if (token && token.startsWith(MCP_TOKEN_PREFIX) && db) {
      const client = await checkMcpToken(db, token).catch(() => undefined);
      if (client) return { id: `client:${client.id}`, repo: `client:${client.name}`, cwd: "", client: { name: client.name, scope: client.scope } };
    }
    return new Response("This turn's token, as Authorization: Bearer <token>.", { status: 401, headers: { "www-authenticate": "Bearer" } });
  };

  /** What this turn may list and call. */
  const seen = (turn: Turn): Map<string, Offered> => {
    const all = offered(o.shown(), o.ctxOf, o.log);
    const scope = turn.scope;
    if (scope) return new Map([...all].filter(([name, t]) => t.pack?.manifest.id === scope.pack || scope.tools.includes(name)));
    if (o.orient) {
      for (const ct of coreOrientTools(o.orient)) {
        if (!all.has(ct.name)) all.set(ct.name, { name: ct.name, tool: ct.tool, readonly: true });
      }
    }
    if (turn.client?.scope === "read") return new Map([...all].filter(([, t]) => t.readonly));
    return all;
  };

  app.get("/mcp", (c) => (o.hosted || !o.isLocal(c.req.raw) ? notHere() : c.body(null, 405, { allow: "POST" })));
  app.delete("/mcp", (c) => (o.hosted || !o.isLocal(c.req.raw) ? notHere() : c.body(null, 405, { allow: "POST" })));

  app.post("/mcp", async (c) => {
    const turn = await guard(c.req.raw);
    if (turn instanceof Response) return turn;
    const text = await c.req.text();
    if (text.length > MAX_REQUEST) return json(rpcError(null, -32600, "Too large."), 413);
    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      return json(rpcError(null, -32700, "Not JSON."), 400);
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return json(rpcError(msg?.id, -32600, "One JSON-RPC 2.0 message."), 400);
    // A notification (initialized, cancelled…) or a response: taken, nothing to say.
    if (msg.id === undefined || msg.id === null) return c.body(null, 202);
    const id = msg.id;
    const params = msg.params && typeof msg.params === "object" ? msg.params : {};

    switch (msg.method) {
      case "initialize": {
        const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
        return json({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "dovre", version: o.version ?? "0" },
            instructions: turn.client
              ? "Tools from this local Dovre. Each says its own limits; a refusal is final, so don't retry it another way."
              : "Tools from the packs of the Dovre that started this session. Each says its own limits; a refusal is final, so don't retry it another way.",
          },
        });
      }
      case "ping":
        return json({ jsonrpc: "2.0", id, result: {} });
      case "tools/list": {
        const tools = [...seen(turn).values()].map((t) => ({ name: t.name, description: t.tool.description, inputSchema: t.tool.input }));
        return json({ jsonrpc: "2.0", id, result: { tools } });
      }
      case "tools/call": {
        const name = typeof params.name === "string" ? params.name : "";
        const t = seen(turn).get(name);
        if (!t) return json(rpcError(id, -32602, `No tool ${name.slice(0, 80)} here.`));
        const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
        const call: ToolCall = { run: turn.id, repo: turn.repo, cwd: turn.cwd };
        let out: { text: string; error?: boolean };
        try {
          out = await t.tool.run(args, (t.pack ? o.ctxOf(t.pack) : undefined) as PackContext, call);
        } catch (e) {
          o.log(`mcp: ${name}: ${(e as Error)?.message ?? e}`);
          out = { text: "The tool failed.", error: true };
        }
        const said = String(out.text ?? "");
        const db = o.db();
        const who = turn.client ? `from ${turn.client.name}` : `from an agent in ${turn.repo}`;
        if (db) await logAction(db, { kind: "mcp.call", target: name, detail: who.slice(0, 200), ok: !out.error }).catch(() => {});
        return json({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: said.length > MAX_RESULT ? `${said.slice(0, MAX_RESULT)}\n…(cut)` : said }], isError: !!out.error } });
      }
      default:
        return json(rpcError(id, -32601, `No method ${msg.method.slice(0, 80)} here.`));
    }
  });
}
