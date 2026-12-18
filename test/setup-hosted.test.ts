/** A new instance hosted (WP-N6): what it has and lacks, by name only; the page before Access says how to add each. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hostedSetup, setupPage, tablesOk } from "../src/hosted/setup.ts";
import { openDb } from "../src/db.ts";
import { H, assertInert } from "./helpers.ts";

const on = (lines: ReturnType<typeof hostedSetup>) => Object.fromEntries(lines.map((l) => [l.name, l.on]));

test("hostedSetup: the essentials needed, the rest advised; a half-set bridge says so; a pack that's off is named", () => {
  const empty = hostedSetup({});
  assert.deepEqual(empty.filter((l) => l.needed).map((l) => [l.name, l.on]), [["Database (D1)", false], ["Its tables", false], ["Who gets in", false]]);
  const db = { prepare: () => ({}) };
  const ready = hostedSetup({ DB: db, CF_ACCESS_TEAM: "t", CF_ACCESS_AUD: "a", HUB: {}, BRIDGE_CLIENT_ID: "x" }, { tables: true, off: [{ id: "shop", name: H, why: H }] });
  assert.ok(ready.filter((l) => l.needed).every((l) => l.on));
  assert.equal(on(ready)["Live pages and review checks (HUB)"], true);
  assert.equal(on(ready)["Allowed emails"], false);
  assert.match(ready.find((l) => l.name.startsWith("The Mac"))!.what, /Half set up/);
  assert.equal(ready.at(-1)!.name, `Pack: ${H}`);
  assert.equal(on(hostedSetup({ DB: db, CF_ACCESS_TEAM: " ", CF_ACCESS_AUD: "a" }, { tables: false }))["Its tables"], false);
});

test("hostedSetup: the review model's line follows the route: AI Gateway by default, the key itself with ASSISTANT_VIA=api-key (or the older BINO_VIA)", () => {
  assert.equal(on(hostedSetup({}))["Review model (AI Gateway)"], false);
  assert.equal(on(hostedSetup({ CF_AIG_TOKEN: "t" }))["Review model (AI Gateway)"], true);
  assert.equal(on(hostedSetup({ BINO_VIA: "api-key" }))["Review model (your key)"], false);
  assert.equal(on(hostedSetup({ BINO_VIA: " API-KEY ", ASSISTANT_API_KEY: "sk-ant-x" }))["Review model (your key)"], true);
  assert.equal(on(hostedSetup({ ASSISTANT_VIA: "api-key", GEMINI_API_KEY: "AIza" }))["Review model (your key)"], true);
});

test("tablesOk: a database with Dovre's migrations answers; without them, or no database, not", async () => {
  assert.equal(await tablesOk(openDb().DB), true);
  assert.equal(await tablesOk(undefined), false);
  assert.equal(await tablesOk({ prepare: () => ({ first: async () => { throw new Error("no such table: settings"); } }) }), false);
});

test("setupPage: only what's needed and missing, each with how; hostile text inert", () => {
  const page = setupPage([{ name: H, on: false, needed: true, what: H, fix: `run \`${H}\`` }, { name: "Advised", on: false, what: "x" }, { name: "Done", on: true, needed: true, what: "y" }]);
  assertInert("setup page", page);
  assert.doesNotMatch(page, /Advised|Done/);
  assert.match(page, /<code>/);
});

test("hostedSetup: the pages listening on the hub: how many, for whom, and worth watching near the room or on the fallback (#539)", () => {
  const line = (pages?: { sockets: number; streams: number; people: number }) => hostedSetup({}, { pages: pages && { ...pages, max: 1024, mine: 32 } }).find((l) => l.name === "Live pages");
  assert.equal(line(), undefined, "without a hub there's nothing to say");
  assert.deepEqual([line({ sockets: 12, streams: 0, people: 4 })!.warn, line({ sockets: 12, streams: 0, people: 4 })!.what], [undefined, "12 listening for 4 people, of 1024 at once (32 a person)"]);
  assert.equal(line({ sockets: 1, streams: 0, people: 1 })!.what, "1 listening for 1 person, of 1024 at once (32 a person)");
  assert.equal(line({ sockets: 0, streams: 0, people: 0 })!.what, "0 listening, of 1024 at once (32 a person)");
  assert.equal(line({ sockets: 900, streams: 0, people: 60 })!.warn, true);
  const fallen = line({ sockets: 3, streams: 2, people: 2 })!;
  assert.deepEqual([fallen.on, fallen.warn], [true, true]);
  assert.match(fallen.what, /2 on the fallback stream, which keeps the hub awake$/);
});

test("hostedSetup: the kept snapshot's size, once there's one: on, worth watching near the limit, off past it (#540)", () => {
  const line = (snapshotBytes?: number) => hostedSetup({}, { snapshotBytes }).find((l) => l.name === "Kept snapshot");
  assert.equal(line(), undefined, "before the first gather there's nothing to say");
  assert.deepEqual([line(133_000)!.on, line(133_000)!.warn, line(133_000)!.what], [true, undefined, "130 KB of the 1.4 MB that can be kept: a fresh start draws it at once"]);
  assert.deepEqual([line(1_300_000)!.on, line(1_300_000)!.warn], [true, true]);
  assert.deepEqual([line(1_800_000)!.on, line(1_800_000)!.what], [false, "1.7 MB, over the 1.4 MB that can be kept: a fresh start gathers before it draws"]);
});
