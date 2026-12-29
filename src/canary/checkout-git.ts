/** What a local checkout's Git says, for the commits pack: read only, and never fetching. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Whether a repo has no commits yet: Git reads it, and its HEAD leads nowhere. */
async function isNew(cwd: string): Promise<boolean> {
  return run("git", ["-C", cwd, "rev-parse", "--verify", "--quiet", "HEAD"], { encoding: "utf8", timeout: 5000 })
    .then(() => false, (err: { code?: unknown }) => err.code === 1);
}

/** The last 30 commits as `hash, time, subject`, NUL between. Empty before the first commit. Throws when Git can't say, so that shows as failed. */
export async function gitLog(cwd: string): Promise<string> {
  try {
    const { stdout } = await run(
      "git",
      ["-C", cwd, "--no-lazy-fetch", "log", "--no-show-signature", "--no-notes", "--no-patch", "-30", "-z", "--format=%H%x00%ct%x00%s", "HEAD"],
      { encoding: "utf8", timeout: 5000 },
    );
    return stdout;
  } catch {
    if (await isNew(cwd)) return "";
    throw new Error("Could not read the checkout’s Git history.");
  }
}

export async function gitCommitDiff(cwd: string, sha: string): Promise<string | undefined> {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) return undefined;
  try {
    const { stdout } = await run(
      "git",
      ["-C", cwd, "--no-lazy-fetch", "show", "--no-ext-diff", "--no-color", "--patch", "--format=", sha],
      { encoding: "utf8", timeout: 5000, maxBuffer: 4 * 1024 * 1024 },
    );
    return stdout.slice(0, 15_000);
  } catch {
    return undefined;
  }
}
