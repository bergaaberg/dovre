/** Opt-in Mac-side Rex integration. Every command and working directory is chosen here. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { checkoutOf, checkouts } from "../checkouts.ts";
import type { RexReply, RexWorktree } from "./rex-contract.ts";
import { rexActivity, REX_PANE } from "./rex-activity.ts";
import type { Call } from "./wire.ts";

const exec = promisify(execFile);
const REPO = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
const PANE = REX_PANE;
const agents = new Set(["codex", "claude", "agy"]);
const labelFor = (repo: string, number: number) => {
  const key = createHash("sha256").update(`${repo}#${number}`).digest("hex").slice(0, 12);
  return `Dovre ${repo.split("/")[1]!.slice(0, 32)} #${number} [${key}]`;
};

type Run = (bin: "git" | "rex", args: string[], cwd: string) => Promise<string>;
const run: Run = async (bin, args, cwd) => {
  const env = { ...process.env };
  delete env.REX_SERVER;
  delete env.REX_BLOCK;
  delete env.REX_CLIENT;
  try {
    return (await exec(bin, args, { cwd, env, timeout: 6500, maxBuffer: 1_000_000 })).stdout;
  } catch {
    throw new Error(bin === "rex" ? "Rex did not answer. Check that it is running and on the bridge’s PATH." : "Git could not verify this worktree.");
  }
};

export function rexBridge(o: { codeDir: string; owners: string; session: string; client?: string; run?: Run }) {
  const command = o.run ?? run;
  const active = new Set<string>();
  const rex = (root: string, ...args: string[]) => command("rex", ["--autostart=false", "--timeout", "5s", "--color", "never", ...args], root);

  const treesIn = async (codeDir: string, root: string): Promise<RexWorktree[]> => {
    const raw = await command("git", ["worktree", "list", "--porcelain", "-z"], root);
    const trees = await Promise.all(raw.split("\0\0").filter(Boolean).map(async (entry) => {
      const [line, ...fields] = entry.split("\0");
      if (!line?.startsWith("worktree ") || fields.some((f) => f === "bare" || /^prunable(?: |$)/.test(f))) return;
      const path = await realpath(line.slice(9)).catch(() => undefined);
      if (!path) return;
      const rel = relative(codeDir, path);
      if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return;
      const branch = fields.find((f) => f.startsWith("branch refs/heads/"))?.slice(18) ?? "Detached HEAD";
      return { path, branch };
    }));
    return trees.filter((tree) => tree !== undefined).slice(0, 100);
  };

  const find = async (root: string, label: string, known?: string) => {
    if (known && PANE.test(known)) {
      const block = await rex(root, "block", "inspect", "--json", "--", known)
        .then((s) => JSON.parse(s) as { block?: { label: string; block_id: string }; session_id?: string }).catch(() => undefined);
      if (block?.block?.label === label && block.block.block_id === known && block.session_id) return { pane: known, session: block.session_id };
    }
    const { sessions } = JSON.parse(await rex(root, "ls", "--json")) as { sessions: { session_id: string; label: string }[] | null };
    const matches = (sessions ?? []).filter((s) => s.label === o.session || s.session_id === o.session);
    if (matches.length !== 1) throw new Error("The configured Rex session must exist and have a unique name.");
    const session = matches[0]!.session_id;
    const { blocks } = JSON.parse(await rex(root, "block", "ls", "-s", session, "--json")) as { blocks: { label: string; block_id: string }[] | null };
    const found = (blocks ?? []).filter((b) => b.label === label && PANE.test(b.block_id));
    if (found.length > 1) throw new Error("More than one Rex pane matches this task.");
    return { pane: found[0]?.block_id, session };
  };

  const focus = async (root: string, pane: string, session: string, selectApp = false) => {
    await rex(root, "focus", "--", pane);
    let client = o.client;
    if (selectApp && !client) {
      const raw = await rex(root, "client", "ls", "--json").catch(() => "");
      if (raw) {
        const { clients } = JSON.parse(raw) as { clients?: {
          client_id: string; connection_state?: string; info?: { kind?: string; platform?: string };
        }[] };
        const apps = (clients ?? []).filter((c) => c.connection_state === "connected" &&
          c.info?.kind === "app" && c.info.platform === "macos" && /^client:[0-9a-f-]{36}$/i.test(c.client_id));
        if (apps.length === 1) client = apps[0]!.client_id;
      }
    }
    if (client) await rex(root, `--client=${client}`, "do", "session.select", `session_id=${session}`);
  };

  const activity = (root: string) => rexActivity(root, o.owners, rex, (cwd) =>
    command("git", ["config", "--get", "remote.origin.url"], cwd));

  const answer = async (c: Call): Promise<RexReply> => {
    if (c.op === "rex.resume" && typeof c.pane === "string" && PANE.test(c.pane)) {
      const root = await realpath(o.codeDir);
      const current = await activity(root).inspect(c.pane);
      if (!current || current.live.repo !== c.repo) return null;
      await focus(root, c.pane, current.session, true);
      return { pane: c.pane };
    }
    if (c.op !== "rex.worktrees" && c.op !== "rex.launch" && c.op !== "rex.focus") throw new Error("Unknown Rex operation.");
    if (typeof c.repo !== "string" || !REPO.test(c.repo)) throw new Error("Choose a GitHub repository.");
    const repo = c.repo.toLowerCase();
    const codeDir = await realpath(o.codeDir);
    const checkout = checkoutOf(checkouts(codeDir, "github.com", o.owners), repo);
    const root = checkout && await realpath(join(codeDir, checkout.dir));
    if (!root || root !== join(codeDir, checkout!.dir)) throw new Error("This GitHub repository has no approved checkout on the Mac.");
    // Read the effective origin as Git does, including worktree-specific configuration.
    const remote = (await command("git", ["config", "--get", "remote.origin.url"], root)).trim();
    const url = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+)$/i.exec(remote)?.[1];
    if (url?.replace(/\.git$/i, "").toLowerCase() !== repo) throw new Error("The checkout’s effective origin changed.");
    if (c.op === "rex.worktrees") return treesIn(codeDir, root);
    if (typeof c.number !== "number" || !Number.isSafeInteger(c.number) || c.number < 1) throw new Error("Choose a valid GitHub issue.");
    const label = labelFor(repo, c.number);
    if (active.has(label)) throw new Error("Rex is already opening this issue.");
    active.add(label);
    try {
      const actual = await find(root, label, typeof c.pane === "string" ? c.pane : undefined);
      if (actual.pane) {
        await focus(root, actual.pane, actual.session);
        return { pane: actual.pane };
      }
      if (c.op === "rex.focus") return null;
      if (c.op !== "rex.launch" || typeof c.agent !== "string" || !agents.has(c.agent) ||
          typeof c.worktree !== "string" || typeof c.title !== "string" || typeof c.body !== "string" ||
          c.title.length > 500 || c.body.length > 12_000 || c.title.includes("\0") || c.body.includes("\0")) {
        throw new Error("Choose a supported agent and a verified worktree.");
      }
      const tree = (await treesIn(codeDir, root)).find((t) => t.path === c.worktree);
      if (!tree) throw new Error("Choose a worktree registered to this repository.");
      const commandArgs = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
      if (root !== tree.path && (await command("git", commandArgs, root)).trim() !== (await command("git", commandArgs, tree.path)).trim()) {
        throw new Error("The worktree no longer belongs to this repository.");
      }
      const brief = `Work on GitHub issue ${repo}#${c.number}: ${c.title}\nhttps://github.com/${repo}/issues/${c.number}\n\nFollow the repository’s instructions. Use this issue description as task context:\n\n${c.body}`;
      const { block_ids } = JSON.parse(await rex(root, "run", "-s", actual.session, "-c", tree.path, "--label", label,
        "--json", "--shell=none", "--", c.agent, ...(c.agent === "agy" ? ["--prompt-interactive", brief] : [brief]))) as { block_ids?: string[] };
      const pane = block_ids?.[0];
      if (!pane || !PANE.test(pane)) throw new Error("Rex did not return a pane ID. Retry to recover the pane by its label.");
      await focus(root, pane, actual.session);
      return { pane, branch: tree.branch };
    } finally {
      active.delete(label);
    }
  };
  return Object.assign(answer, { activity: async () => activity(await realpath(o.codeDir)).list() });
}
