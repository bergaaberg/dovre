import { basename, isAbsolute, relative, sep } from "node:path";
import { realpath } from "node:fs/promises";
import { repoOfUrl } from "../checkouts.ts";
import { owns } from "../owners.ts";
import type { Session } from "../sources/claude.ts";

export const REX_PANE = /^block:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Rex = (root: string, ...args: string[]) => Promise<string>;
type Git = (cwd: string) => Promise<string>;
type Proc = { pid?: number; name?: string; path?: string; argv0?: string; cwd?: string };
type Record = { id?: string; state?: string; effective_app?: string; app?: string; owner?: Proc; title?: string; updated_at?: string };
/** A pane that is there, but whose program Rex didn't tell us about. */
export type UnreadPane = { pane: string; label?: string };
type Block = { block_id: string; label?: string; creator_name?: string; placement?: string };

const harnessOf = (p: Proc) => {
  const names = [p.name, p.path, p.argv0].flatMap((name) => typeof name === "string" ? [basename(name).replace(/\.exe$/i, "")] : []);
  if (names.some((name) => /^codex(?:-(?:aarch64|x86_64)-(?:apple-darwin|pc-windows-msvc))?$/.test(name))) return "codex" as const;
  if (names.some((name) => /^(?:agy|antigravity)(?:-cli|-binary)?$/.test(name))) return "agy" as const;
  if (names.includes("claude")) return "claude" as const;
  return undefined;
};

export function rexActivity(root: string, owners: string, rex: Rex, origin: Git, includeClaude = false, host = "github.com") {
  const read = async <T>(...args: string[]) => JSON.parse(await rex(root, ...args)) as T;
  /** The agent in a pane: undefined when there's none (of mine), null when there is one and where it works can't be told. */
  const pane = async (id: string, label?: string): Promise<Session | null | undefined> => {
    if (!REX_PANE.test(id)) return undefined;
    const [process, status] = await Promise.all([
      read<{ foreground?: Proc; ancestors?: Proc[]; last_exit?: unknown }>("block", "call", "-b", id, "process"),
      read<{ records?: Record[] }>("block", "call", "-b", id, "program_status").catch(() => undefined),
    ]);
    if (process.last_exit != null || !process.foreground) return undefined;
    const agent = [process.foreground, ...(process.ancestors ?? [])].find((p) => harnessOf(p));
    if (!agent?.pid) return undefined;
    const harness = harnessOf(agent)!;
    if (harness === "claude" && !includeClaude) return;
    const dir = agent.cwd ?? process.foreground.cwd;
    if (!dir) return null;
    const cwd = await realpath(dir).catch(() => undefined);
    if (!cwd) return null;
    const rel = relative(root, cwd);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
    const repo = repoOfUrl(await origin(cwd), host)?.toLowerCase();
    if (!repo || !owns(owners, repo.split("/")[0]!)) return undefined;
    const app = harness === "agy" ? /^(?:agy|antigravity|antigravity-cli)$/i : harness === "claude" ? /^(?:claude|claude-code)$/i : /^codex$/i;
    const signal = status?.records?.find((r) => !r.id && app.test(r.effective_app ?? r.app ?? "") &&
      (!r.owner || (r.owner.pid === agent.pid && (r.owner.name === agent.name || harnessOf(r.owner) === harness))));
    const activity = signal?.state === "working" ? "busy" : signal?.state === "blocked" ? "waiting"
      : ["idle", "done", "error"].includes(signal?.state ?? "") ? "idle" : "unknown";
    const title = signal?.title || (label && label !== "shell" ? label : harness === "codex" ? "Codex session" : harness === "claude" ? "Claude session" : "Antigravity session");
    const at = Date.parse(signal?.updated_at ?? "");
    return {
      sessionId: id.slice("block:".length).toLowerCase(), rexPane: id, ...(label ? { rexLabel: label } : {}), kind: "rex", live: true, harness,
      repo, status: activity, title: title?.replace(/[\r\n]/g, " ").slice(0, 140),
      statusSince: Number.isFinite(at) ? at : undefined, prs: [], subagentsRunning: 0,
    };
  };

  const inspect = async (id: string) => {
    const info = await read<{ block?: Block; session_id?: string }>("block", "inspect", "--json", "--", id);
    if (info.block?.block_id !== id || info.block.creator_name !== "com.superlogical.terminal" || info.block.placement !== "placed" ||
        !/^session:[\da-f-]{36}$/i.test(info.session_id ?? "")) return undefined;
    const live = await pane(id, info.block.label);
    return live ? { live, session: info.session_id! } : undefined;
  };

  /** `unread`: told of each pane that couldn't be read, which isn't the same as a pane that's gone. */
  const list = async (session?: string, unread?: (pane: UnreadPane) => void) => {
    const { sessions } = await read<{ sessions?: { session_id: string }[] }>("ls", "--json");
    const selected = session ? (sessions ?? []).filter(s => s.session_id === session) : sessions ?? [];
    if (session && !selected.length) throw new Error("Rex session unavailable");
    const lists = await Promise.all(selected.slice(0, 12).map(({ session_id }) =>
      read<{ blocks?: Block[] }>("block", "ls", "-s", session_id, "--json").then((r) => r.blocks ?? []).catch((err) => {
        if (unread) throw err;
        return [];
      })));
    const placed = lists.flat().filter((b) => b.creator_name === "com.superlogical.terminal" && b.placement === "placed");
    const blocks = placed.slice(0, 48);
    const missed = (b: Block) => unread?.({ pane: b.block_id, ...(b.label ? { label: b.label } : {}) });
    placed.slice(48).forEach(missed);
    const active: Session[] = [];
    for (let i = 0; i < blocks.length; i += 6) {
      const batch = await Promise.all(blocks.slice(i, i + 6).map((b) => pane(b.block_id, b.label).catch(() => null).then((s) => {
        if (s === null) missed(b);
        return s ?? undefined;
      })));
      active.push(...batch.filter((s) => s !== undefined));
    }
    return active;
  };
  return { inspect, list };
}
