/**
 * Hosted GitHub Actions deploy approval/rejection runners for the canary (#708).
 * Zero `src/packs/core/` imports and zero Node-only runtime modules.
 */
import { logAction } from "../../actions/deploys.ts";
import type { D1 } from "../../db.ts";
import { newestWaiting, pendingEnvs, reviewDeploy, type Ghe, type Run } from "../../sources/ghe.ts";

async function safeLog(
  db: D1,
  entry: { kind: string; target: string; detail?: string; ok: boolean; error?: string },
): Promise<void> {
  try {
    await logAction(db, entry);
  } catch {
    // Keep deploy actions working even if the optional `actions` table is unmigrated.
  }
}

export async function decideHostedDeploy(
  ghe: Ghe,
  db: D1,
  repo: string,
  run: number,
  state: "approved" | "rejected",
): Promise<{ ok: boolean; message: string }> {
  const target = `${repo} run ${run}`;
  try {
    const envs = await pendingEnvs(ghe, repo, run);
    if (!envs.length) return { ok: false, message: `${target} no longer waits for you.` };
    await reviewDeploy(
      ghe,
      repo,
      run,
      envs,
      state,
      state === "approved" ? "Approved from Dovre" : "Rejected from Dovre",
    );
    await safeLog(db, { kind: `deploy.${state}`, target, ok: true });
    return { ok: true, message: `${state === "approved" ? "Approved" : "Rejected"} ${target}.` };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await safeLog(db, { kind: `deploy.${state}`, target, ok: false, error });
    return { ok: false, message: `Couldn't ${state === "approved" ? "approve" : "reject"} ${target}: ${error}` };
  }
}

type RawRun = {
  id: number;
  name: string;
  display_title: string;
  actor: { login: string };
  created_at: string;
  html_url: string;
  head_sha: string;
  head_branch: string;
};

export async function rejectHostedSuperseded(
  ghe: Ghe,
  db: D1,
  repo: string,
  workflow: string,
  rounds = 5,
): Promise<{ ok: boolean; message: string; ids: number[] }> {
  let done = 0;
  const ids: number[] = [];
  let kept: number | undefined;
  const failed: string[] = [];

  for (let round = 0; round < rounds; round++) {
    const raw = (await ghe.rest<{ workflow_runs: RawRun[] }>(`/repos/${repo}/actions/runs?status=waiting&per_page=100`)).workflow_runs;
    const runs: Run[] = raw.map((r) => ({
      id: r.id,
      name: r.name,
      title: r.display_title,
      actor: r.actor.login,
      createdAt: r.created_at,
      url: r.html_url,
      sha: r.head_sha.slice(0, 7),
      headSha: r.head_sha,
      branch: r.head_branch,
    }));
    const group = newestWaiting(runs).find((g) => g.top.name === workflow);
    kept ??= group?.top.id;
    const targets = group ? [group.top, ...group.superseded].filter((r) => r.id !== kept) : [];
    if (!targets.length) break;

    let progressed = false;
    for (let i = 0; i < targets.length; i += 6) {
      await Promise.all(
        targets.slice(i, i + 6).map(async (r) => {
          try {
            const envs = await pendingEnvs(ghe, repo, r.id);
            if (!envs.length) return;
            await reviewDeploy(ghe, repo, r.id, envs, "rejected", `Superseded by run ${kept} (rejected from Dovre)`);
            done++;
            ids.push(r.id);
            progressed = true;
          } catch (err) {
            failed.push(`${r.id}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }),
      );
    }
    if (!progressed || raw.length < 100) break;
  }

  if (!done && !failed.length) {
    return { ok: false, message: `Nothing superseded in ${repo} · ${workflow}.`, ids };
  }
  await safeLog(db, {
    kind: "deploy.reject-superseded",
    target: `${repo} · ${workflow}`,
    detail: `${done} rejected, kept run ${kept}`,
    ok: !failed.length,
    ...(failed.length ? { error: failed.slice(0, 5).join("; ") } : {}),
  });
  return failed.length
    ? { ok: false, message: `Rejected ${done}; ${failed.length} failed, first: ${failed[0]}`, ids }
    : { ok: true, message: `Rejected ${done} superseded runs in ${repo} · ${workflow}; kept run ${kept}.`, ids };
}
