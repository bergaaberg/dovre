import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentSessionRecord } from "../src/canary/agents.ts";
import { createWorkspaceHost } from "../src/canary/host.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import type { Deploy } from "../src/sources/ghe.ts";

const sha1 = "a".repeat(40);
const sha2 = "b".repeat(40);

function makeLog(hash: string, msg: string) {
  return [hash, "1700000000", msg, ""].join("\0");
}

test("switching checkout discards in-flight history and waits for the new read", async () => {
  const old = Promise.withResolvers<string>();
  const next = Promise.withResolvers<string>();
  let initial = true;
  const host = await createWorkspaceHost({
    repos: ["owner/a", "owner/b"], owners: "owner",
    checkouts: [{ repo: "owner/a", cwd: "a" }, { repo: "owner/b", cwd: "b" }],
    loadGit: async ({ repo }) => {
      if (repo === "owner/b") return next.promise;
      return initial ? makeLog(sha1, "Original A") : old.promise;
    },
  });
  initial = false;
  const reading = host.refresh("git");
  const switching = host.selectCheckout("owner/b");
  const commits = () => JSON.stringify(host.current().get("packs commits"));
  assert.doesNotMatch(commits(), /Original A/);
  old.resolve(makeLog(sha1, "Late A"));
  await reading;
  assert.doesNotMatch(commits(), /Late A/);
  next.resolve(makeLog(sha2, "New B"));
  assert.equal(await switching, true);
  assert.match(commits(), /New B/);
});

test("failed checkout read cannot fall back to another checkout's commits", async () => {
  const host = await createWorkspaceHost({
    repos: ["owner/a", "owner/b"], owners: "owner",
    checkouts: [{ repo: "owner/a", cwd: "a" }, { repo: "owner/b", cwd: "b" }],
    loadGit: async ({ repo }) => {
      if (repo === "owner/b") throw new Error("read failed");
      return makeLog(sha1, "Original A");
    },
  });
  await host.selectCheckout("owner/b");
  assert.equal(host.statuses().git.state, "error");
  assert.equal(host.statuses().git.data, null);
  assert.doesNotMatch(JSON.stringify([...host.current()]), /Original A/);
});

test("createWorkspaceHost unifies Git, GitHub, Deploys, Agents, and Now ranking", async () => {
  const deploy: Deploy = {
    id: 101,
    name: "Deploy web",
    title: "Release v2.0",
    actor: "ola",
    createdAt: "2026-12-26T10:00:00Z",
    url: "https://github.com/owner/web/actions/runs/101",
    sha: sha1.slice(0, 7),
    headSha: sha1,
    branch: "main",
    repo: "owner/web",
    envs: [{ id: 1, name: "production" }],
    superseded: [],
    more: false,
  };
  const sessions: AgentSessionRecord[] = [{
    sessionId: "s-1",
    repo: "owner/web",
    intent: "issue",
    targetRef: "#12",
    harness: "claude",
    state: "needs_input",
    pane: "pane:1",
    title: "Agent waiting on choice",
    updatedAt: Date.parse("2026-12-26T11:30:00Z"),
  }];
  let activeLog = makeLog(sha1, "Web HEAD");
  const host = await createWorkspaceHost({
    repos: ["owner/web", "owner/api"],
    owners: "owner",
    checkouts: [
      { repo: "owner/web", cwd: "/code/web", label: "web" },
      { repo: "owner/api", cwd: "/code/api", label: "api" },
    ],
    loadGit: async (c) => (c.repo === "owner/api" ? makeLog(sha2, "API HEAD") : activeLog),
    github: {
      rest: async <T>(path: string): Promise<T> => {
        if (path.includes("/issues?")) return [] as T;
        if (path.includes("/pulls?")) {
          return (path.includes("owner/web")
            ? [{
                number: 42,
                title: "Failing PR",
                state: "open",
                html_url: "https://github.com/owner/web/pull/42",
                updated_at: "2026-12-26T11:00:00Z",
                user: { login: "kari" },
                head: { sha: sha1, ref: "fix" },
                base: { ref: "main", repo: { full_name: "owner/web" } },
              }]
            : []) as T;
        }
        if (path.includes("/check-runs")) {
          return { check_runs: [{ status: "completed", conclusion: "failure" }] } as T;
        }
        throw new Error(`Unexpected path: ${path}`);
      },
    },
    loadDeploys: async () => [deploy],
    loadSessions: async () => sessions,
    now: () => Date.parse("2026-12-26T12:00:00Z"),
  });

  const views = host.current();
  const needsTitles = views.get("needs")!.sections[0].rows.map((r) => r.title);
  assert.deepEqual(needsTitles, [
    "Agent waiting on choice",
    "Release v2.0",
    "Failing PR",
  ]);
  assert.match(views.get("packs commits")!.sections[0].rows[0].title, /Web HEAD/);

  // 2C checkout switch updates active checkout and refreshes local Git log.
  const switched = await host.selectCheckout("owner/api");
  assert.equal(switched, true);
  assert.equal(host.activeCheckout()?.repo, "owner/api");
  assert.match(host.current().get("packs commits")!.sections[0].rows[0].title, /API HEAD/);

  // Unknown checkout rejected.
  assert.equal(await host.selectCheckout("stranger/repo"), false);
  assert.equal(host.activeCheckout()?.repo, "owner/api");

  // Hub emits on change.
  let events = 0;
  const unsub = host.hub.subscribe(() => { events++; });
  activeLog = makeLog(sha2, "Web updated");
  await host.selectCheckout("owner/web");
  assert.ok(events >= 1);
  unsub();
});

test("missing providers stay offline without breaking host, and skin toggle preserves query state", async () => {
  const host = await createWorkspaceHost({
    repos: ["owner/web"],
    owners: "owner",
    now: () => Date.parse("2026-12-26T12:00:00Z"),
  });
  const statuses = host.statuses();
  assert.equal(statuses.github.state, "offline");
  assert.equal(statuses.deploys.state, "offline");
  assert.equal(statuses.agents.state, "offline");

  const views = host.current();
  const editorial = String(renderWorkspacePage(views, views.get("now")!, false));
  assert.match(editorial, /class="cx-skin-toggle"[^>]*skin=workbench[^>]*>Workbench<\/a>/);

  const workbench = String(renderWorkspacePage(views, views.get("packs commits")!, true, false, undefined, undefined, undefined, "workbench"));
  assert.match(workbench, /class="cx-skin-toggle"[^>]*mode=terminal[^>]*>Editorial<\/a>/);
  assert.match(workbench, /class="cx-skin-toggle"[^>]*skin=editorial/, "the way back is named, or a kept skin wins");
  assert.equal(workbench.match(/skin=editorial/g)?.length, 1);
});

test("host publishes once per changed or added commit on the same checkout", async () => {
  let log = makeLog(sha1, "First");
  const host = await createWorkspaceHost({
    repos: ["owner/web"], owners: "owner", loadCommits: async () => log,
  });
  let events = 0;
  host.hub.subscribe(() => events++);
  log = makeLog(sha1, "Renamed");
  await host.refresh("git");
  assert.equal(events, 1);
  await host.refresh("git");
  assert.equal(events, 1);
  log = makeLog(sha2, "Second") + log;
  await host.refresh("git");
  assert.equal(events, 2);
});

test("refreshing unchanged data as time passes publishes nothing", async () => {
  let now = 1_766_900_000_000;
  const host = await createWorkspaceHost({
    repos: ["owner/web"], owners: "owner", now: () => now, loadCommits: async () => makeLog(sha1, "First"),
    loadTasks: async () => ({ tasks: [], runs: [] }), loadSessions: async () => [], loadDeploys: async () => [],
  });
  let events = 0;
  host.hub.subscribe(() => events++);
  for (let i = 0; i < 5; i++) {
    now += 60_000;
    await host.refresh();
  }
  assert.equal(events, 0);
});
