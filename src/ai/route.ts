/**
 * How reviews and review checks reach a model, chosen by ASSISTANT_VIA (or the older BINO_VIA): `claude` (Claude Code's CLI, headless, the default
 * when it's here), `omp` (a Copilot model, no tools), `copilot` (Copilot CLI, no tools, src/ai/copilotcli.ts)
 * or `off`. Every route has the same shape, so
 * the page never knows which one answered.
 *
 * The CLI route runs `claude -p` with nothing to act with: no tools, no MCP servers, no settings,
 * skills or session file, in an empty folder of its own. It only talks; what it knows comes in
 * the prompt. It starts on the worker thread (src/spawn.ts), since starting
 * claude.exe stalls whoever starts it for about a second here.
 */
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ran, runOff } from "../spawn.ts";
import type { Tool } from "../tools.ts";
import type { OmpAsker } from "./omp.ts";
import { agyCli, codexCli } from "./llm.ts";
import { type ApiKeyOpts, apiKeyRouteOf, type CfGatewayOpts, gatewayRouteOf, type OpenRouterOpts, openRouterRouteOf } from "./gateway.ts";

export const VIAS = ["claude", "omp", "copilot", "agy", "codex", "api-key", "cf-gateway", "openrouter", "off"] as const;
type ModelVia = (typeof VIAS)[number];

/** How the review model answers, for its setting (ASSISTANT_VIA, Settings → Work): every route but off. */
export const VIA_CHOICES: { value: Exclude<ModelVia, "off">; label: string }[] = [
  { value: "claude", label: "Claude Code" },
  { value: "omp", label: "Copilot (omp)" },
  { value: "copilot", label: "Copilot CLI" },
  { value: "agy", label: "Antigravity (agy): keeps its tools" },
  { value: "codex", label: "Codex: keeps its tools, read-only" },
  { value: "api-key", label: "Direct API key (cheap model recommended)" },
  { value: "cf-gateway", label: "Cloudflare AI Gateway" },
  { value: "openrouter", label: "OpenRouter" },
];

/** One call: a system prompt and the conversation so far as one message in, the reply out. */
/** `signal`: aborting it stops the call (a Stop): a request is cancelled, a program killed. */
/** `onText`: the reply so far, each time it grows, on the routes that stream (the rest answer once). */
export type Ask = (p: { system: string; user: string; model?: string; signal?: AbortSignal; onText?: (soFar: string) => void }) => Promise<{ text: string; cost: number }>;

export type Route = {
  via: ModelVia;
  /** Whether the model can answer; when not, `why` says what to do about it. */
  ready: boolean;
  why?: string;
  ask?: Ask;
  /** The model for talking, and the cheap one memory is kept with. */
  model: string;
  reflectModel: string;
};

/** ASSISTANT_VIA as set, or what fits: Claude Code when it's here, else agy, else omp (a Copilot model), else Copilot CLI, else off. */
export function viaOf(setting: string | undefined, claudeFound: boolean, ompFound = false, copilotFound = false, agyFound = false): ModelVia {
  const s = (setting ?? "").trim().toLowerCase();
  if ((VIAS as readonly string[]).includes(s)) return s as ModelVia;
  // agy and Codex are never picked by themselves: they can't be run without their tools (src/ai/llm.ts).
  void agyFound;
  return claudeFound ? "claude" : ompFound ? "omp" : copilotFound ? "copilot" : "off";
}

export {
  type ApiKeyOpts,
  apiKeyRouteOf,
  type CfGatewayOpts,
  createApiKeyAsk,
  createCfGatewayAsk,
  createOpenRouterAsk,
  directModelOf,
  gatewayModelOf,
  type OpenRouterOpts,
  openRouterModelOf,
  openRouterRouteOf,
} from "./gateway.ts";

/** The CLI's arguments: talk only (no tools, no MCP, no settings, no session kept). `stream`: one JSON event a line, the reply's text as it's written. */
export function modelArgs(system: string, model: string, stream = false): string[] {
  return [
    "-p",
    "--model", model,
    ...(stream ? ["--output-format", "stream-json", "--verbose", "--include-partial-messages"] : ["--output-format", "json"]),
    "--tools", "",
    "--strict-mcp-config",
    "--mcp-config", '{"mcpServers":{}}',
    "--setting-sources", "",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--system-prompt", system,
  ];
}

type Result = { type?: string; is_error?: boolean; result?: unknown; total_cost_usd?: unknown };

/** stream-json's last `result` line, when there is one. */
const resultLine = (out: string): Result | undefined => {
  for (const l of out.split(/\r?\n/).reverse()) {
    if (!l.includes('"result"')) continue;
    try {
      const j = JSON.parse(l) as Result;
      if (j.type === "result") return j;
    } catch {}
  }
  return undefined;
};

/** What the CLI answered (one JSON object, or stream-json's lines): the reply and its cost, or why it didn't. */
function parseReply(r: Ran): { text: string; cost: number } {
  let j: Result | undefined;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    j = resultLine(r.stdout);
  }
  if (!j) throw new Error((r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
  if (j.is_error || r.code !== 0) throw new Error(String(j.result ?? r.stderr ?? `exit ${r.code}`).slice(0, 300));
  return { text: String(j.result ?? "").trim(), cost: Number(j.total_cost_usd ?? 0) };
}

type Run = (bin: string, args: string[], opts: { cwd?: string; timeoutMs?: number; input?: string; signal?: AbortSignal; onStdout?: (chunk: string) => void }) => Promise<Ran>;

/** Reads stream-json as it comes: each text delta grows the reply, which goes to `onText`. */
function streamText(onText: (soFar: string) => void): (chunk: string) => void {
  let buf = "";
  let text = "";
  return (chunk) => {
    buf += chunk;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const l of lines) {
      if (!l.includes("text_delta")) continue;
      try {
        const j = JSON.parse(l) as { type?: string; event?: { type?: string; delta?: { type?: string; text?: string } } };
        const d = j.event?.delta;
        if (j.type === "stream_event" && j.event?.type === "content_block_delta" && d?.type === "text_delta" && d.text) {
          text += d.text;
          onText(text);
        }
      } catch {}
    }
  };
}

/**
 * `copilot`: the omp route, a Copilot model with no tools, no MCP and no session (src/ai/omp.ts);
 * it talks and keeps memory with the model it was made with.
 */
export function routeOf(o: { via: ModelVia; claude?: Tool; copilot?: OmpAsker; copilotCli?: Ask; copilotCliModel?: string; agy?: Tool; codex?: Tool; apiKey?: ApiKeyOpts; cfGateway?: CfGatewayOpts; openRouter?: OpenRouterOpts; model?: string; reflectModel?: string; run?: Run; log?: (line: string) => void }): Route {
  const model = o.model || "sonnet";
  const reflectModel = o.reflectModel || "haiku";
  const base = { via: o.via, model, reflectModel };
  if (o.via === "off") return { ...base, ready: false, why: "No review model: pick one under Settings → Work (Model for reviews)." };
  if (o.via === "api-key") return apiKeyRouteOf({ apiKey: o.apiKey, model: o.model, reflectModel: o.reflectModel, log: o.log });
  if (o.via === "openrouter") return openRouterRouteOf({ openRouter: o.openRouter, model: o.model, reflectModel: o.reflectModel, log: o.log });
  if (o.via === "copilot") {
    const m = o.copilotCliModel || "auto";
    const at = { via: o.via, model: m, reflectModel: m };
    if (!o.copilotCli) return { ...at, ready: false, why: "The model through Copilot CLI needs it installed (`copilot` on the PATH, or COPILOT_BIN)." };
    return { ...at, ready: true, ask: o.copilotCli };
  }
  if (o.via === "omp") {
    const c = o.copilot;
    const why = c ? c.why() : "The model through Copilot needs omp (`omp` on the PATH).";
    const at = { via: o.via, model: c?.model ?? "", reflectModel: c?.model ?? "" };
    if (why || !c) return { ...at, ready: false, why };
    return {
      ...at,
      ready: true,
      ask: async ({ system, user }) => {
        const text = (await c.ask(user, { system })).trim();
        o.log?.(`model: ${c.model} (Copilot)`);
        return { text, cost: 0 };
      },
    };
  }
  if (o.via === "cf-gateway") return gatewayRouteOf({ cfGateway: o.cfGateway, model: o.model, reflectModel: o.reflectModel, log: o.log });
  if (o.via === "agy") {
    const m = o.model || "flash";
    const at = { via: o.via, model: m, reflectModel: o.reflectModel || "flash_lite" };
    const agy = o.agy;
    if (!agy) {
      return { ...at, ready: false, why: "The model talks through agy, which isn't here: install it (`agy` on the PATH) or set AGY_BIN." };
    }
    const ask = agyCli({ bin: agy.bin, pre: agy.pre, timeoutMs: 180_000, run: o.run });
    return {
      ...at,
      ready: true,
      ask: async (p) => {
        const got = await ask({ ...p, model: p.model || m });
        o.log?.(`model: ${p.model || m} (agy)`);
        return got;
      },
    };
  }
  if (o.via === "codex") {
    // Empty: Codex's own default model (its config.toml).
    const at = { via: o.via, model: o.model || "", reflectModel: o.reflectModel || o.model || "" };
    const codex = o.codex;
    if (!codex) return { ...at, ready: false, why: "The model talks through Codex, which isn't here: install it (`codex` on the PATH) or set CODEX_BIN." };
    const ask = codexCli({ bin: codex.bin, pre: codex.pre, timeoutMs: 180_000, run: o.run });
    return {
      ...at,
      ready: true,
      ask: async (p) => {
        const got = await ask({ ...p, model: p.model || undefined });
        o.log?.(`model: ${p.model || "default model"} (Codex)`);
        return got;
      },
    };
  }
  const claude = o.claude;
  if (!claude) return { ...base, ready: false, why: "The model talks through Claude Code, which isn't here: install it (`claude` on the PATH) or set CLAUDE_BIN." };
  const run = o.run ?? runOff;
  // An empty folder of its own: no CLAUDE.md or project settings to pick up.
  const cwd = join(tmpdir(), "dovre-model");
  mkdirSync(cwd, { recursive: true });
  const ask: Ask = async ({ system, user, model: m, signal, onText }) => {
    const r = await run(claude.bin, [...claude.pre, ...modelArgs(system, m || model, !!onText)], { cwd, input: user, timeoutMs: 180_000, signal, ...(onText ? { onStdout: streamText(onText) } : {}) });
    const got = parseReply(r);
    o.log?.(`model: ${m || model}, $${got.cost.toFixed(4)}`);
    return got;
  };
  return { ...base, ready: true, ask };
}
