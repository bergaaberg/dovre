import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { rexBridge } from "../src/bridge/rex.ts";

test("the Rex bridge only launches a fixed agent in an approved, registered worktree and resumes that pane", async (t) => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "dovre-rex-")));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "repo");
  const tree = join(root, "linked worktree");
  const foreign = join(parent, "unrelated");
  await Promise.all([mkdir(join(root, ".git"), { recursive: true }), mkdir(tree, { recursive: true }), mkdir(foreign)]);
  await writeFile(join(root, ".git", "config"), '[remote "origin"]\n url = https://github.com/owner/repo.git\n');

  const calls: string[][] = [];
  let label = "";
  const pane = "block:12345678-1234-1234-1234-123456789abc";
  const bridge = rexBridge({ codeDir: parent, owners: "owner", session: "Hurven", run: async (bin, args) => {
    calls.push([bin, ...args]);
    if (bin === "git") {
      if (args[0] === "config") return "https://github.com/owner/repo.git\n";
      if (args[0] === "rev-parse") return join(root, ".git");
      return [`worktree ${root}\0branch refs/heads/main\0\0`, `worktree ${tree}\0branch refs/heads/feat/42\0\0`].join("");
    }
    switch (args[5]) {
      case "ls": return JSON.stringify({ sessions: [{ session_id: "s1", label: "Hurven" }] });
      case "block":
        return args[6] === "inspect"
          ? JSON.stringify({ block: { label, block_id: pane }, session_id: "s1" })
          : JSON.stringify({ blocks: label ? [{ label, block_id: pane }] : [] });
      case "run":
        label = args[args.indexOf("--label") + 1]!;
        return JSON.stringify({ block_ids: [pane] });
      case "focus": return "";
    }
    throw new Error("Unexpected command");
  }});

  const task = { op: "rex.launch", repo: "owner/repo", number: 42, worktree: tree, agent: "agy", title: "A title", body: "A body `with shell syntax`." };
  assert.deepEqual(await bridge({ op: "rex.worktrees", repo: task.repo }), [{ path: root, branch: "main" }, { path: tree, branch: "feat/42" }]);
  await assert.rejects(bridge({ ...task, repo: "other/repo" }), /no approved checkout/);
  await assert.rejects(bridge({ ...task, op: "rex.run" }), /Unknown Rex operation/);
  await assert.rejects(bridge({ ...task, worktree: foreign }), /registered to this repository/);
  await assert.rejects(bridge({ ...task, agent: "bash" }), /supported agent/);

  assert.deepEqual(await bridge(task), { pane, branch: "feat/42" });
  const launch = calls.find((call) => call[0] === "rex" && call[6] === "run")!;
  assert.equal(launch[launch.indexOf("-c") + 1], tree);
  const argv = launch.slice(launch.indexOf("--") + 1);
  assert.deepEqual(argv.slice(0, 2), ["agy", "--prompt-interactive"]);
  assert.ok(argv[2]!.endsWith(task.body));
  assert.deepEqual(await bridge({ op: "rex.focus", repo: task.repo, number: 42, pane }), { pane });
  assert.deepEqual(await bridge(task), { pane });
  assert.equal(calls.filter((call) => call[0] === "rex" && call[6] === "run").length, 1);
});
