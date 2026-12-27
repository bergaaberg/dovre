import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { dispatchAction, type ActionInput } from "../src/canary/actions.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { composableFixtures } from "../src/canary/blocks.ts";
import { deploysPack } from "../src/canary/deploys.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";
import type { Deploy } from "../src/sources/ghe.ts";

const sha1 = "a".repeat(40);
const headers = {
  cookie: "dovre_canary=tok",
  origin: "http://localhost",
  "content-type": "application/x-www-form-urlencoded",
};

function buildWorkspace() {
  const { reviewsPack, boardPack } = composableFixtures();
  const deploy: Deploy = {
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
    superseded: [],
    more: false,
  };
  return workspace("Actions", [deploysPack({ deploys: [deploy] }), reviewsPack, boardPack], (): View[] => [
    { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
  ]);
}

test("renders ActionDescriptor forms in Workspace and read-only hints in Terminal", () => {
  const views = buildWorkspace();
  const deployView = views.get("packs deploys show 101")!;
  const wsHtml = String(renderWorkspacePage(views, deployView, false, false, "packs deploys"));
  assert.match(wsHtml, /method="post" action="\/act"/);
  assert.match(wsHtml, /class="cx-action-form"/);
  assert.match(wsHtml, /name="actionId" value="approve"/);
  assert.doesNotMatch(wsHtml, /\sstyle="/i);

  const boardTask = views.get("packs board show T-201")!;
  const boardHtml = String(renderWorkspacePage(views, boardTask, false, false, "packs board"));
  assert.match(boardHtml, /<select name="field_agent">/);
  assert.match(boardHtml, /<input type="text" name="field_branch"/);

  const termHtml = String(renderWorkspacePage(views, deployView, true));
  assert.match(termHtml, /Actions \(Workspace only\)/);
  assert.match(termHtml, /Requires confirmation in Workspace/);
  assert.doesNotMatch(termHtml, /action="\/act"/);
});

test("POST /act enforces auth, origin, version, typed fields, and logs audit rows", async () => {
  const views = buildWorkspace();
  const db = openDb().DB;
  const calls: ActionInput[] = [];
  const app = createWorkspaceApp(
    (_, q) => q,
    "tok",
    views,
    undefined,
    {
      db,
      handle: async (input) => {
        calls.push(input);
        return { ok: true, message: `Ran ${input.op}` };
      },
    },
  );

  // Without act config, POST /act is 404.
  assert.equal((await createWorkspaceApp((_, q) => q, "tok", views).request("http://localhost/act", { method: "POST", headers })).status, 404);
  // Missing cookie or bad origin rejected.
  assert.equal((await app.request("http://localhost/act", { method: "POST", headers: { origin: headers.origin, "content-type": headers["content-type"] } })).status, 404);
  assert.ok((await app.request("http://localhost/act", { method: "POST", headers: { ...headers, origin: "http://evil.test" } })).status >= 400);

  // Valid deploy approve redirects with feedback and writes audit log.
  const okRes = await app.request("http://localhost/act", {
    method: "POST",
    headers,
    body: new URLSearchParams({
      command: "packs deploys show 101",
      actionId: "approve",
      op: "deploys.approve",
      version: sha1,
    }),
  });
  assert.equal(okRes.status, 303);
  assert.match(okRes.headers.get("location") ?? "", /act=ok/);
  assert.equal(calls.length, 1);

  // Feedback banner renders cleanly on follow-up GET.
  const pageRes = await app.request("http://localhost" + okRes.headers.get("location")!, { headers: { cookie: headers.cookie } });
  assert.match(await pageRes.text(), /Ran deploys\.approve/);

  // Stale version and invalid select choice are refused and audited.
  const stale = await dispatchAction(
    views,
    new URLSearchParams({ command: "packs deploys show 101", actionId: "approve", op: "deploys.approve", version: "old" }),
    async () => ({ ok: true, message: "should not run" }),
    { db },
  );
  assert.equal(stale.ok, false);
  assert.match(stale.message, /changed/i);

  const badSelect = await dispatchAction(
    views,
    new URLSearchParams({ command: "packs board show T-201", actionId: "start-task", op: "board.start", version: "v1", field_agent: "sh" }),
    async () => ({ ok: true, message: "should not run" }),
    { db },
  );
  assert.equal(badSelect.ok, false);
  assert.match(badSelect.message, /Invalid choice/);

  assert.equal((await recentActions(db, 10)).length, 3);
  assert.equal(calls.length, 1);
});
