import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import {
  deploysPack,
  deploysContributions,
  executeDeployAction,
  type DeployDecisionOverlay,
} from "../src/canary/deploys.ts";
import { inspection, plain } from "../src/canary/model.ts";
import { workspace } from "../src/canary/pack.ts";
import { projectHomeViews } from "../src/canary/projections.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";
import { decide, rejectSuperseded } from "../src/packs/core/deploys/act.ts";
import type { Deploy, Ghe } from "../src/sources/ghe.ts";

const sha1 = "a".repeat(40);
const sha2 = "b".repeat(40);

function sampleDeploy(overrides?: Partial<Deploy>): Deploy {
  return {
    id: 101,
    name: "Deploy web",
    title: "Release v1.4.2",
    actor: "ola",
    createdAt: "2026-12-26T10:00:00Z",
    url: "https://github.com/owner/web/actions/runs/101",
    sha: sha1.slice(0, 7),
    headSha: sha1,
    branch: "main",
    repo: "owner/web",
    envs: [{ id: 1, name: "production" }],
    superseded: [{
      id: 100,
      name: "Deploy web",
      title: "Release v1.4.1",
      actor: "kari",
      createdAt: "2026-12-26T09:00:00Z",
      url: "https://github.com/owner/web/actions/runs/100",
      sha: sha2.slice(0, 7),
      headSha: sha2,
      branch: "main",
    }],
    more: false,
    ...overrides,
  };
}

function fakeGhe(opts?: { pendingIds?: number[]; waitingRuns?: number[] }) {
  const posts: { path: string; body: unknown }[] = [];
  const ghe = {
    host: "github.com",
    rest: async <T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> => {
      if (init?.method === "POST") {
        posts.push({ path, body: init.body });
        return {} as T;
      }
      if (path.includes("/pending_deployments")) {
        const match = /\/runs\/(\d+)\//.exec(path);
        const run = Number(match?.[1] ?? 0);
        const allowed = opts?.pendingIds ?? [101, 100];
        if (!allowed.includes(run)) return [] as T;
        return [{ environment: { id: 1, name: "production" }, current_user_can_approve: true }] as T;
      }
      if (path.includes("/actions/runs?status=waiting")) {
        const ids = opts?.waitingRuns ?? [101, 100];
        return {
          workflow_runs: ids.map((id, i) => ({
            id,
            name: "Deploy web",
            display_title: `Release ${id}`,
            actor: { login: "ola" },
            created_at: new Date(Date.parse("2026-12-26T10:00:00Z") - i * 60_000).toISOString(),
            html_url: `https://github.com/owner/web/actions/runs/${id}`,
            head_sha: i === 0 ? sha1 : sha2,
            head_branch: "main",
          })),
        } as T;
      }
      throw new Error(`Unexpected path: ${path}`);
    },
  } as unknown as Ghe;
  return { ghe, posts };
}

test("deploysPack renders across Workspace, Terminal, CLI, JSON, and Now with sanitization", async () => {
  const deploy = sampleDeploy({ title: 'Release <script>alert(1)</script> style="color:red"' });
  const input = {
    deploys: [deploy],
    log: [{ id: 1, at: "2026-12-26T11:00:00Z", kind: "deploy.approved", target: "owner/web run 99", detail: null, ok: 1, error: null }],
    now: Date.parse("2026-12-26T12:00:00Z"),
  };
  const pack = deploysPack(input);
  assert.deepEqual(pack.defaultClicks, { "deploy.approve": "twice" }, "only what goes to production asks first");
  assert.equal(pack.entries[0].actions?.length, 3);
  const contribution = deploysContributions(input);
  const views = workspace("Deploys pilot", [pack], () => {
    const home = projectHomeViews([contribution], { now: input.now, timeZone: "Europe/Oslo" });
    return [home.now, home.today, home.needs];
  });

  // Now projection ranks waiting deploy and links back cleanly.
  assert.equal(views.get("needs")!.sections[0].rows[0].command, "packs deploys show 101");
  assert.equal(inspection(views, views.get("packs deploys show 101")!, "now")?.source.command, "now");

  const listHtml = String(renderWorkspacePage(views, views.get("packs deploys")!, false));
  assert.match(listHtml, /class="cx-metrics"/);
  assert.match(listHtml, /class="cx-table-wrap"/);
  assert.match(listHtml, /class="cx-col-secondary"/);
  assert.doesNotMatch(listHtml, /<script>/i);
  assert.doesNotMatch(listHtml, /\sstyle="/i);

  const detailHtml = String(renderWorkspacePage(views, views.get("packs deploys show 101")!, false, false, "packs deploys"));
  assert.match(detailHtml, /class="cx-props"/);
  assert.match(detailHtml, /production/);

  const termHtml = String(renderWorkspacePage(views, views.get("packs deploys")!, true));
  assert.match(termHtml, /data-number="1"/);

  const cli = plain(views.get("packs deploys")!);
  assert.match(cli, /DEPLOY QUEUE/);
  assert.match(cli, /→ packs deploys show 101/);

  const app = createWorkspaceApp((_, q) => q, "tok", views);
  const jsonRes = await app.request("http://localhost/api/view?q=packs+deploys+show+101", {
    headers: { Cookie: "dovre_canary=tok" },
  });
  assert.equal(jsonRes.status, 200);
  const json = await jsonRes.json();
  assert.equal(json.actions?.length, 3);

  // Decided overlay and approve:false strip write actions.
  const decided = new Map<number, DeployDecisionOverlay>([[101, { state: "approved" }], [100, { state: "rejected" }]]);
  const overlaid = deploysPack({ deploys: [deploy], decided });
  assert.equal(overlaid.entries[0].actions, undefined);
  assert.equal(overlaid.entries[0].group, "Decided");
  assert.equal(deploysPack({ deploys: [deploy], approve: false }).entries[0].actions, undefined);
});

test("executeDeployAction reuses decide/rejectSuperseded with owner, version, and audit guards", async () => {
  const db = openDb().DB;
  const deploy = sampleDeploy();
  const decidedLog: { ids: number[]; state: string }[] = [];
  const { ghe, posts } = fakeGhe();
  const base = {
    ghe,
    db,
    owners: "owner",
    approve: true,
    currentDeploys: () => [deploy],
    decide,
    rejectSuperseded,
    onDecided: (ids: number[], state: "approved" | "rejected") => decidedLog.push({ ids, state }),
  };

  assert.equal((await executeDeployAction({ op: "deploys.approve", repo: "owner/web", runId: 101, version: sha1 }, { ...base, approve: false })).reason, "approval_disabled");
  assert.equal((await executeDeployAction({ op: "deploys.approve", repo: "other/web", runId: 101, version: sha1 }, base)).reason, "unauthorized_repo");
  assert.equal((await executeDeployAction({ op: "deploys.approve", repo: "owner/web", runId: 999, version: sha1 }, base)).reason, "not_found");
  assert.equal((await executeDeployAction({ op: "deploys.approve", repo: "owner/web", runId: 101, version: sha2 }, base)).reason, "stale_version");

  const okApprove = await executeDeployAction({ op: "deploys.approve", repo: "owner/web", runId: 101, version: sha1 }, base);
  assert.equal(okApprove.ok, true);
  assert.equal(posts.length, 1);

  const okSuperseded = await executeDeployAction({ op: "deploys.reject_superseded", repo: "owner/web", runId: 101, workflow: "Deploy web", version: sha1 }, base);
  assert.equal(okSuperseded.ok, true);
  assert.deepEqual(okSuperseded.ids, [100]);

  const logged = await recentActions(db, 10);
  assert.equal(logged.length, 2);
  assert.equal(logged[0].kind, "deploy.reject-superseded");
  assert.equal(logged[1].kind, "deploy.approved");
  assert.equal(decidedLog.length, 2);

  // Run no longer waiting returns forge_rejected cleanly.
  const emptyForge = fakeGhe({ pendingIds: [] });
  const gone = await executeDeployAction({ op: "deploys.reject", repo: "owner/web", runId: 101, version: sha1 }, { ...base, ghe: emptyForge.ghe });
  assert.equal(gone.ok, false);
  assert.equal(gone.reason, "forge_rejected");
});
