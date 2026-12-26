import assert from "node:assert/strict";
import { test } from "node:test";
import { inspection } from "../src/canary/model.ts";
import { workspace } from "../src/canary/pack.ts";
import {
  classifyDueBucket,
  isSameLocalDay,
  isWithinRolling24h,
  localDayKey,
  projectHomeViews,
  type PackContribution,
} from "../src/canary/projections.ts";

test("projectHomeViews ranks Now priority, deduplicates events, and preserves source commands", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const contributions: PackContribution[] = [
    {
      packId: "agents",
      attention: [
        { id: "active-1", kind: "active_work", title: "Refactoring router", timestamp: now - 1000, command: "packs agents show a1" },
        { id: "blocked-1", dedupeKey: "pr-42", kind: "blocked_agent", title: "Agent waiting on input", timestamp: now - 5000, command: "packs agents show b1" },
      ],
    },
    {
      packId: "prs",
      attention: [
        // Lower-priority duplicate of dedupeKey "pr-42" must collapse away.
        { id: "ci-dup", dedupeKey: "pr-42", kind: "failed_checks", title: "CI failed on PR 42", timestamp: now - 100, command: "packs prs show 42" },
        { id: "rev-1", kind: "review_requested", title: "Review PR 18", timestamp: now - 2000, command: "packs prs show 18" },
      ],
    },
    {
      packId: "deploys",
      attention: [
        { id: "dep-1", kind: "pending_decision", title: "Approve prod deploy", timestamp: now - 3000, command: "packs deploys show 9" },
      ],
    },
  ];
  const views = projectHomeViews(contributions, { now, timeZone: "Europe/Oslo" });
  const titles = views.needs.sections[0].rows.map((r) => r.title);
  assert.deepEqual(titles, [
    "Agent waiting on input",
    "Approve prod deploy",
    "Review PR 18",
  ]);
  assert.equal(views.needs.sections[0].rows[0].command, "packs agents show b1");
  assert.equal(views.now.sections[1].rows[0].title, "Refactoring router");
  assert.equal(views.now.blocks?.[0].kind, "metrics");
});

test("distinguishes local calendar day from rolling 24h across DST transitions", () => {
  // Spring-forward in Europe/Oslo: 2026-03-29 (CET UTC+1 -> CEST UTC+2, 23-hour local day).
  const springDayLate = Date.parse("2026-03-29T21:30:00Z"); // 2026-03-29 23:30 CEST
  const prevDayLate = Date.parse("2026-03-28T22:30:00Z");   // 2026-03-28 23:30 CET
  assert.equal(localDayKey(springDayLate, "Europe/Oslo"), "2026-03-29");
  assert.equal(localDayKey(prevDayLate, "Europe/Oslo"), "2026-03-28");
  assert.equal(isSameLocalDay(prevDayLate, springDayLate, "Europe/Oslo"), false);
  assert.equal(isWithinRolling24h(prevDayLate, springDayLate), true);
  assert.equal(classifyDueBucket(prevDayLate, springDayLate, "Europe/Oslo"), "overdue");

  // Fall-back in Europe/Oslo: 2026-10-25 (CEST UTC+2 -> CET UTC+1, 25-hour local day).
  const fallStart = Date.parse("2026-10-24T22:30:00Z"); // 2026-10-25 00:30 CEST
  const fallEnd = Date.parse("2026-10-25T22:45:00Z");   // 2026-10-25 23:45 CET (24h15m later!)
  assert.equal(isSameLocalDay(fallStart, fallEnd, "Europe/Oslo"), true);
  assert.equal(isWithinRolling24h(fallStart, fallEnd), false);

  const views = projectHomeViews([{
    packId: "tasks",
    agenda: [
      { id: "t-done-today", title: "Ship DST fix", completedAt: fallStart },
      { id: "t-overdue", title: "Check logs", dueAt: prevDayLate },
    ],
    activity: [
      { id: "a-old-24h", title: "Early morning build", timestamp: fallStart },
    ],
  }], { now: fallEnd, timeZone: "Europe/Oslo" });

  assert.deepEqual(views.today.sections[2].rows.map((r) => r.title), ["Ship DST fix"]);
  assert.deepEqual(views.today.sections[3].rows, []);
});

test("handles missing providers, stale notes, cross-viewer isolation, and inspection return links", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const empty = projectHomeViews([], { now, timeZone: "UTC" });
  assert.equal(empty.now.summary, "0 waiting · 0 active");
  assert.equal(empty.today.sections[0].rows.length, 0);
  const planBlock = empty.today.blocks?.[1];
  assert.equal(planBlock?.kind === "table" && planBlock.empty, "No pack providers connected.");

  const mixed: PackContribution[] = [
    {
      packId: "github",
      packName: "GitHub",
      stale: true,
      attention: [
        { id: "pub", kind: "review_requested", title: "Shared PR", timestamp: now },
        { id: "priv-alice", viewer: "alice", kind: "blocked_agent", title: "Alice private task", timestamp: now },
      ],
    },
    {
      packId: "notes",
      viewer: "bob",
      attention: [
        { id: "priv-bob", kind: "pending_decision", title: "Bob private note", timestamp: now },
      ],
    },
  ];
  const unscoped = projectHomeViews(mixed, { now, timeZone: "UTC" });
  assert.deepEqual(unscoped.needs.sections[0].rows.map((r) => r.title), ["Shared PR"]);
  assert.match(unscoped.now.summary, /Stale: GitHub/);

  const alice = projectHomeViews(mixed, { now, timeZone: "UTC", viewer: "alice" });
  assert.deepEqual(alice.needs.sections[0].rows.map((r) => r.title), ["Alice private task", "Shared PR"]);

  // Verify direct link and return navigation back into Now projection.
  const views = workspace("Proj", [{
    id: "tasks",
    name: "Tasks",
    icon: "tasks",
    about: "Tasks",
    entries: [{ id: "T-1", title: "Check projection", note: "Today", group: "To do", detail: "Detail" }],
  }], () => {
    const p = projectHomeViews([{
      packId: "tasks",
      attention: [{ id: "att-1", kind: "pending_decision", title: "Check projection", timestamp: now, command: "packs tasks show T-1" }],
    }], { now, timeZone: "UTC" });
    return [p.now, p.today, p.needs];
  });
  const back = inspection(views, views.get("packs tasks show T-1")!, "now");
  assert.equal(back?.source.command, "now");
});
