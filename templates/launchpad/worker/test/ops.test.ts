import assert from "node:assert/strict";
import { test } from "node:test";
import { health, ops } from "../src/ops.ts";

test("Dovre gets a health and figures it can show", async () => {
  const { tone, summary } = await health();
  assert.ok(["ok", "warn", "bad", "neutral"].includes(tone));
  assert.ok(summary);
  const { metrics, alerts } = await ops();
  assert.ok(metrics.length <= 12);
  assert.equal(new Set(alerts.map((a) => a.id)).size, alerts.length);
});
