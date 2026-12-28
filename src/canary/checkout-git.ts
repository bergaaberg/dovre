/** What a local checkout's Git says, for the commits pack: read only, and never fetching. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The last 30 commits as `hash, time, subject`, NUL between. Empty when Git can't say. */
export async function gitLog(cwd: string): Promise<string> {
  try {
    const { stdout } = await run(
      "git",
      ["-C", cwd, "--no-lazy-fetch", "log", "--no-show-signature", "--no-notes", "--no-patch", "-30", "-z", "--format=%H%x00%ct%x00%s", "HEAD"],
      { encoding: "utf8", timeout: 5000 },
    );
    return stdout;
  } catch {
    return "";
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
