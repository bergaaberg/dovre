import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { rexBridge } from "../src/bridge/rex.ts";
import { rexDesk } from "../src/canary/rex.ts";
import { openDb } from "../src/db.ts";
import { harnessesOn } from "../src/tools.ts";
import { createGhe } from "../src/sources/ghe.ts";

export async function localRex(log: string, serve: boolean) {
  const session = process.env.DOVRE_REX_SESSION?.trim();
  const owners = process.env.REPO_OWNERS?.trim();
  if (!session || !owners) throw new Error("Set DOVRE_REX_SESSION and REPO_OWNERS for --rex.");
  const cwd = realpathSync(process.cwd());
  const codeDir = realpathSync(process.env.CODE_DIR || dirname(cwd));
  const origin = execFileSync("git", ["config", "--get", "remote.origin.url"], { encoding: "utf8" }).trim();
  const repo = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+)$/i
    .exec(origin)?.[1].replace(/\.git$/i, "").toLowerCase();
  if (!repo) throw new Error("Use a GitHub checkout with a plain origin URL.");
  const bridge = rexBridge({ codeDir, owners, session, client: process.env.DOVRE_REX_CLIENT?.trim() });
  const trees = await bridge({ op: "rex.worktrees", repo });
  if (!Array.isArray(trees) || !trees.some(t => t.path === cwd)) throw new Error("Use a registered checkout under CODE_DIR.");
  const token = process.env.GITHUB_TOKEN;
  const github = token ? createGhe({ host: "github.com", token,
    fetchFn: (url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000) }),
  }) : undefined;
  const db = openDb(serve ? { path: "dist/canary/rex.sqlite" } : {}).DB;
  const loadGit = async () => execFileSync("git", [
    "--no-lazy-fetch", "log", "--no-show-signature", "--no-notes", "--no-patch", "-30", "-z",
    "--format=%H%x00%ct%x00%s", "HEAD",
  ], { encoding: "utf8", timeout: 5000 });
  const desk = await rexDesk({ enabled: harnessesOn(process.env.AGENT_HARNESSES), repo, cwd, owners, log, loadGit, bridge, github, db });
  if (serve) desk.start();
  return desk;
}
