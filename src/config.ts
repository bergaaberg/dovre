/**
 * What's switched on, and how (WP-A23): each pane's switch and its main options. Set on Settings
 * (and on the first-run page), kept in the settings table under "config" as KEY → value, the same
 * keys `.dev.vars` takes. `.dev.vars` and the environment still win: a key set there shows as fixed.
 * Read once at start (src/index.ts), so a change applies on restart.
 *
 * An off pane is gone from the side menu, search and Today, its pages are 404, and its background
 * work never starts.
 */
import type { D1 } from "./db.ts";
import type { Env } from "./env.ts";
import { VIA_CHOICES, viaOf } from "./ai/route.ts";

export type Choice = { value: string; label: string };
/**
 * A setting: a choice (the first is the default), a number, text matching `pattern`, or a set of
 * choices ticked on their own (kept as a comma-separated list; all ticked is the default, empty).
 * `placeholder` shows the default.
 */
export type Field =
  | { key: string; label: string; hint?: string; placeholder?: string; kind: "choice"; choices: Choice[] }
  | { key: string; label: string; hint?: string; placeholder?: string; kind: "number"; min: number; max: number }
  | { key: string; label: string; hint?: string; placeholder?: string; kind: "text"; pattern: RegExp }
  | { key: string; label: string; hint?: string; placeholder?: string; kind: "set"; choices: Choice[] };

/** `model`: the model reviews and checks ask (ASSISTANT_VIA); `terminal`: the pty host. */
export const PANE_IDS = ["model", "terminal"] as const;
export type PaneId = (typeof PANE_IDS)[number];

/** What this machine has: a pane that needs something missing can't run, whatever its switch says. */
export type Found = { claude: boolean; omp: boolean; /** omp's Copilot profile is set up (src/ai/omp.ts). Unset: as `omp`. */ copilot?: boolean; /** Copilot CLI (`copilot`) is here. */ copilotCli?: boolean; agy?: boolean; codex?: boolean; pwsh?: boolean; db?: boolean; terminals: boolean; /** This is Windows. Unset: yes, for tests and old callers. */ windows?: boolean };

/** Comma-separated names: letters, digits, . _ - only. */
const LIST = /^[\w.\-]+(\s*,\s*[\w.\-]+)*$/;

/** The settings that aren't a pack's: where things are, and how Dovre talks. */
export const GENERAL: Field[] = [
  { key: "REPO_OWNERS", label: "Owners to track", hint: "Orgs and users on the host, comma-separated; the first is where short names (repo#12) belong", kind: "text", pattern: LIST, placeholder: "my-org, my-user" },
  { key: "CODE_DIR", label: "Code folder", hint: "Your checkouts sit right in it (<folder>/<repo>)", kind: "text", pattern: /^[^"<>|?*\r\n]{1,260}$/ },
  {
    key: "AGENT_HARNESSES",
    label: "Agent CLIs to use",
    hint: "Ticked ones are offered for agent turns, in the model pickers and as terminal programs, and their sessions are listed (those this machine has). Reviews and summaries pick their own",
    kind: "set",
    choices: [{ value: "claude", label: "Claude Code" }, { value: "omp", label: "Copilot · omp" }, { value: "copilot", label: "Copilot CLI" }, { value: "agy", label: "Antigravity · agy" }, { value: "codex", label: "Codex" }],
  },
  {
    key: "AI_VIA",
    label: "Model for packs",
    hint: "What packs ask once you allow them (Settings → Packs → the pack). Automatic: Claude Code when it's here, else Copilot through omp, else Copilot CLI. Applies on restart",
    kind: "choice",
    choices: [{ value: "auto", label: "Automatic" }, { value: "claude", label: "Claude Code" }, { value: "omp", label: "Copilot · omp" }, { value: "copilot", label: "Copilot CLI" }, { value: "agy", label: "Antigravity · agy" }, { value: "codex", label: "Codex" }, { value: "off", label: "None" }],
  },
  {
    key: "ASSISTANT_VIA",
    label: "Model for reviews",
    hint: "What agent reviews and the check of your own review ask. Automatic: Claude Code when it's here, else Copilot. Applies on restart",
    kind: "choice",
    choices: [{ value: "auto", label: "Automatic" }, ...VIA_CHOICES, { value: "off", label: "None" }],
  },
  { key: "GREETING", label: "Greeting language", hint: "en (Good morning) or no (God morgen)", kind: "choice", choices: [{ value: "en", label: "English" }, { value: "no", label: "Norsk" }] },
  { key: "TZ_NAME", label: "Timezone", hint: "An IANA timezone name (e.g. Europe/Oslo). Empty or invalid: this machine's own zone (UTC when hosted)", kind: "text", pattern: /^[A-Za-z0-9_+\/-]{1,64}$/, placeholder: "this machine's zone" },
];

/** Each pane as it is now: wanted (its switch), running (it can run here too), how, and why not. */
export type PaneState = { id: PaneId; wanted: boolean; on: boolean; via?: string; why?: string };

/** A switch that isn't "off" (or no/false/0) is on. */
const isOff = (v: string | undefined) => /^(off|no|false|0)$/i.test((v ?? "").trim());

export function panesOf(env: Partial<Env> & Record<string, unknown>, f: Found): Record<PaneId, PaneState> {
  const v = env as Record<string, string | undefined>;
  const simple = (id: PaneId, key: string | undefined, can: boolean, why: string): PaneState => {
    const wanted = !key || !isOff(v[key]);
    return { id, wanted, on: wanted && can, why: wanted && !can ? why : undefined };
  };
  const windows = f.windows !== false;
  const copilot = f.copilot ?? f.omp;
  const noCopilot = f.omp ? "Copilot through omp isn't set up yet: see Setup." : "Needs omp (`omp` on the PATH).";
  const cli = !!f.copilotCli;
  const modelRaw = v.ASSISTANT_VIA ?? v.BINO_VIA;
  const modelVia = viaOf(isOff(modelRaw) ? "off" : modelRaw, f.claude, f.omp, cli, !!f.agy);
  const hasDirectKey = !!(v.ASSISTANT_API_KEY || v.ANTHROPIC_API_KEY || v.OPENAI_API_KEY || v.GEMINI_API_KEY);
  const hasOpenRouter = !!(v.OPENROUTER_API_KEY || v.ASSISTANT_API_KEY);
  const modelCan =
    modelVia === "claude"
      ? f.claude
      : modelVia === "omp"
        ? copilot
        : modelVia === "copilot"
          ? cli
          : modelVia === "agy"
            ? !!f.agy
            : modelVia === "codex"
              ? !!f.codex
              : modelVia === "api-key"
                ? hasDirectKey
                : modelVia === "openrouter"
                  ? hasOpenRouter
                  : modelVia === "cf-gateway"
                    ? !!(v.CF_ACCOUNT_ID && v.CF_AIG_TOKEN)
                    : false;
  const noCli = "Needs Copilot CLI (`copilot` on the PATH, or COPILOT_BIN).";
  const noAgy = "Needs agy (`agy` on the PATH, or AGY_BIN).";
  const noCodex = "Needs Codex (`codex` on the PATH, or CODEX_BIN).";
  const noApiKey = "Needs ASSISTANT_API_KEY (or ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY) in .dev.vars.";
  const noOpenRouter = "Needs OPENROUTER_API_KEY in .dev.vars.";
  const noGateway = "Needs CF_ACCOUNT_ID and CF_AIG_TOKEN in .dev.vars.";
  return {
    model: {
      id: "model",
      wanted: modelVia !== "off",
      on: modelCan,
      via: modelVia,
      why:
        modelVia !== "off" && !modelCan
          ? modelVia === "claude"
            ? "Needs Claude Code (`claude` on the PATH)."
            : modelVia === "copilot"
              ? noCli
              : modelVia === "agy"
                ? noAgy
                : modelVia === "codex"
                  ? noCodex
                  : modelVia === "api-key"
                    ? noApiKey
                    : modelVia === "openrouter"
                      ? noOpenRouter
                      : modelVia === "cf-gateway"
                        ? noGateway
                        : noCopilot
          : undefined,
    },
    // On or off as their packs are: these say only whether they can run here.
    terminal: simple("terminal", undefined, f.terminals, "Needs the launcher built (go build -o ../bin/dovre . in launcher/, or scripts/install.ps1)."),
  };
}

/** Which panes run, for the app (src/app.ts): only `false` hides one, so tests and old callers see everything. */
export type PanesOn = Partial<Record<PaneId, boolean>>;
export const runningOf = (p: Record<PaneId, PaneState>): PanesOn => Object.fromEntries(PANE_IDS.map((id) => [id, p[id].on]));

// ── Kept in the settings table ──

export type Config = Record<string, string>;
const KEYS = new Set([...GENERAL.map((g) => g.key), "SETUP_DONE"]);

export async function loadConfig(db: D1): Promise<Config> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'config'").first<{ value: string }>();
  try {
    const v = JSON.parse(row?.value ?? "{}");
    // Only keys this file knows, as strings: an old or edited row can't set anything else.
    return Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter(([k, x]) => KEYS.has(k) && typeof x === "string")) as Config;
  } catch {
    return {};
  }
}

export async function saveConfig(db: D1, c: Config): Promise<void> {
  const clean = Object.fromEntries(Object.entries(c).filter(([k, x]) => KEYS.has(k) && typeof x === "string"));
  await db.prepare("INSERT OR REPLACE INTO settings (key, value, at) VALUES ('config', ?, ?)").bind(JSON.stringify(clean), new Date().toISOString()).run();
}

/** Which of a set's choices a value ticks: empty (the default) is all of them, and an unknown name none. */
export const ticked = (f: Extract<Field, { kind: "set" }>, value: string | undefined): Set<string> => {
  const list = (value ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return new Set(list.length ? list : f.choices.map((c) => c.value));
};

/** A posted set: `<key>.<choice>` per ticked box. All ticked is the default (""); none is "none". */
const setValue = (f: Extract<Field, { kind: "set" }>, form: Record<string, unknown>): string => {
  const on = f.choices.filter((c) => form[`${f.key}.${c.value}`] !== undefined).map((c) => c.value);
  return on.length === f.choices.length ? "" : on.length ? on.join(", ") : "none";
};

const fieldValue = (f: Field, raw: unknown, form: Record<string, unknown> = {}): string | undefined => {
  if (f.kind === "set") return setValue(f, form);
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  if (f.kind === "choice") return f.choices.some((c) => c.value === s) ? s : undefined;
  if (f.kind === "number") return /^\d{1,4}$/.test(s) && Number(s) >= f.min && Number(s) <= f.max ? s : s === "" ? "" : undefined;
  return s === "" || f.pattern.test(s) ? s : undefined;
};

/**
 * A posted Settings form as config, by key. Fixed keys (set in .dev.vars or the environment) are left as they were; a value that isn't
 * one of the field's is refused, with what was wrong. An empty field means "the default".
 */
export function configFromForm(form: Record<string, unknown>, was: Config, fixed: Set<string>, opts: { general?: boolean } = {}): { config: Config; bad: string[] } {
  const next: Config = { ...was };
  const bad: string[] = [];
  const put = (key: string, value: string | undefined, label: string) => {
    if (fixed.has(key)) return;
    if (value === undefined) bad.push(label);
    else if (value === "") delete next[key];
    else next[key] = value;
  };
  if (opts.general) for (const g of GENERAL) if (g.key in form) put(g.key, fieldValue(g, form[g.key], form), g.label);
  return { config: next, bad };
}
