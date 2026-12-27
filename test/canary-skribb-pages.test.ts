/** Skribb's Live, Visibility and AI pages in the canary, and the image briefs with their one write. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { View } from "../src/canary/pack.ts";
import { resolver } from "../src/canary/resolve.ts";
import { SKRIBB_OPERATIONS } from "../src/canary/skribb.ts";
import { actions, canary as open, facts, poison, rows } from "./skribb-canary.ts";
import { autocontentMedia, ki, puls, synlighet } from "./skribb-pages.ts";

const canary = (pages: NonNullable<Parameters<typeof open>[4]> = {}) => open(undefined, undefined, undefined, undefined, pages);
const by = "alice@example.com";
const LIVE = "packs skribb tab live";
const SEEN = "packs skribb tab visibility";
const AI = "packs skribb tab ai";
const numbers = (v: View, title: string) => {
  const m = v.blocks?.find((b) => b.kind === "metrics" && b.title === title);
  assert.ok(m?.kind === "metrics", `No numbers called ${title}`);
  return Object.fromEntries(m.items.map((i) => [i.label, i.value]));
};

test("Live: the last minutes, the newest lines first, and today so far", async () => {
  const c = await canary();
  const v = await c.view(LIVE);
  assert.deepEqual(numbers(v, "Right now"), { "Arrivals, last 5 minutes": "1", "Wizard steps, last 5 minutes": "2", "New accounts today": "1", "Hub views today": "17" });
  assert.deepEqual(rows(v, "As it happens").map((r) => r.slice(1, 3)), [
    ["New account", ""],
    ["Arrived from Search (google.com)", "/lag-nettside"],
    ["Wizard, website: saw the finished page (frisor), from the front page", ""],
    ["Went on to the sign-up page", "/kom-i-gang"],
    ["Wizard, website: opened, from the front page", ""],
    ["Arrived from Direct or unknown", "/"],
  ]);
  assert.deepEqual(rows(v, "Today, from arrival to account").map((r) => r.slice(0, 3)), [
    ["Arrived", "35", ""], ["Viewed a door or package", "12", "34%"], ["Opened a wizard", "8", "23%"], ["Saw the finished page", "3", "8.6%"], ["Viewed the sign-up page", "4", "11%"], ["Made an account", "1", "2.9%"],
  ]);
  assert.deepEqual(rows(v, "Today's wizards"), [["Website", "6", "3", "1"], ["Newsletter", "2", "0", "0"]]);
  const chart = v.blocks!.find((b) => b.kind === "chart");
  assert.ok(chart?.kind === "chart");
  assert.deepEqual(chart.series.map((s) => s.values.reduce((a, b) => a + b, 0)), [2, 3]);
});

test("Live asks for what was picked, and looks again by itself while it's open", async () => {
  const c = await canary();
  const all = await c.view("packs skribb live --window 3h --show everything --visits all");
  assert.ok(c.asked.includes('["puls",{"minutes":180,"include":"all"}]'));
  assert.ok(rows(all, "As it happens").some((r) => r[1] === "A creator opened innlegg"));
  assert.ok(rows(all, "As it happens").some((r) => r[1] === "Trial started"), "within three hours, not within one");
  assert.match(await c.page(LIVE), /<main data-every="15">/);
  assert.doesNotMatch(await c.page(AI), /data-every/);
  const down = await canary({ puls: () => { throw new Error("busy"); } });
  assert.match(await down.page(LIVE), /<main data-every="15">/, "a failed look doesn't stop the next one");
});

test("Live says when the numbers are a floor, or can't be read", async () => {
  const c = await canary({ puls: () => ({ ...puls(), limit: 3, configured: false, wizard: { error: "timeout" }, today: { ...puls().today, visits: { error: "today is down" } } }) });
  const html = await c.page(LIVE);
  assert.match(html, /newest 3 rows of page views came/);
  assert.match(html, /no analytics token/);
  assert.match(html, /timeout/);
  assert.match(html, /today is down/);
  assert.equal(numbers(await c.view(LIVE), "Right now")["Wizard steps, last 5 minutes"], "—", "never a zero for what wasn't read");
  const quiet = await canary({ puls: () => ({ ...puls(), visits: { data: [] }, wizard: { data: [] }, accounts: { data: [] } }) });
  assert.match(await quiet.page(LIVE), /Quiet\. New rows/);
});

test("Visibility: Google against the days before, what it's shown for, and who fetches it", async () => {
  const c = await canary();
  const v = await c.view(SEEN);
  assert.ok(c.asked.includes('["synlighet",{"days":90}]'));
  assert.deepEqual(numbers(v, "In short"), { "Clicks from Google": "40", "Times shown": "2,000", "Clicked when shown": "2%", "Average position": "18.4", "Signups from search": "3", "Fetched for an AI answer": "14" });
  assert.match(JSON.stringify(v.blocks), /\+15 on the 90 days before/);
  assert.deepEqual(rows(v, "Pages"), [["/", "120", "3", "4.0"], ["/%C3%A5", "120", "3", "14.3"]]);
  assert.deepEqual(rows(v, "Times shown, by host (skribb.no is 12%)")[0], ["skribb.no", "300", "10", "75%"]);
  assert.deepEqual(rows(v, "Fetched live because somebody asked an AI"), [["/llms.txt", "ChatGPT-User", "9", "1"]]);
  assert.deepEqual(rows(v, "Crawlers"), [["GPTBot", "Answer engine", "50", "25%"]]);
  assert.equal(facts(v)["No fetches from"], "Bingbot");
});

test("Visibility: a page opens the searches behind it, on the same window", async () => {
  const c = await canary();
  assert.match(await c.page("packs skribb visibility --days 28"), /q=packs\+skribb\+visibility\+--days\+28\+--page\+guider\.frakt/);
  const v = await c.view("packs skribb visibility --days 28 --page guider.frakt");
  assert.ok(c.asked.includes('["synlighet",{"days":28,"page":"/guider/frakt"}]'));
  assert.deepEqual(rows(v, "Written for"), [["fraktløsning nettbutikk", "10", "1", "8.5"], ["fraktkostnader", "Not shown", "", ""]]);
  assert.deepEqual(rows(v, "Shown for"), [["frakt bring", "120", "3", "14.3"]]);
  const unset = await canary({ synlighet: () => ({ ...synlighet(), search: null, zone: { error: "zone down" }, live: undefined, signups: undefined }) });
  const html = await unset.page(SEEN);
  assert.match(html, /GSC_SERVICE_ACCOUNT_JSON/);
  assert.match(html, /zone down/);
});

test("AI: what each feature may cost and did, and how the latest moves went", async () => {
  const c = await canary();
  const v = await c.view(AI);
  assert.deepEqual(numbers(v, "The assistant"), { "Open to": "Everyone", "Spent today": "$5.20" });
  assert.equal(facts(v)["Closed for everyone"], "AI_GATEWAY missing");
  assert.deepEqual(rows(v, "Latest website moves").map((r) => r.slice(0, 7)), [
    ["kari.no", "Three answers that weren't choices", "$0.421", "7", "12", "3", "4,500"],
    ["ola.no", "Done", "$0.200", "4", "8", "0", "2,100"],
  ]);
  assert.deepEqual(rows(v, "Pages that didn't make it"), [["kari.no", "om-oss", "too long; no heading"], ["kari.no", "kontakt", "No reason stored"]]);
  assert.match(await c.page(AI), /q=packs\+skribb\+briefs\+pending/);
});

test("image briefs: a list per standing, and one with its prompt and only the moves that fit", async () => {
  const c = await canary();
  const v = await c.view("packs skribb briefs all");
  assert.deepEqual(rows(v, "Image briefs").map((r) => r.slice(0, 3)), [["Sjokoladekake på en time", "Fjordnytt", "Waiting, post held"], ["God natt", "drom", "Attached"], ["Rar adresse", "Fjordnytt", "Waiting"]]);
  assert.deepEqual(rows(await c.view("packs skribb briefs attached"), "Image briefs").length, 1);
  const one = await c.view("packs skribb brief b1");
  assert.equal(facts(one)["Send it without"], "media-release --handle fjord --slug sjokoladekake");
  assert.match(JSON.stringify(one.blocks), /Mykt lys fra venstre\./);
  assert.deepEqual(actions(one), ["Mark attached", "Skip"]);
  assert.deepEqual(actions(await c.view("packs skribb brief b2")), ["Back to waiting", "Skip"]);
  assert.deepEqual(actions(await c.view("packs skribb brief b3")), [], "one Skribb couldn't find by its slug can't be moved");
  assert.match(facts(await c.view("packs skribb brief borte"))["Couldn't be read"]!, /no such brief/);
});

test("moving a brief is Skribb's own write, as the operator, on what was just read", async () => {
  let media = autocontentMedia;
  const c = await canary({ autocontentMedia: (q: never) => media(q) });
  assert.equal((await c.press("packs skribb brief b1", "attached", { slug: "noe-annet" })).message, "Marked as attached.");
  assert.deepEqual(c.writes, [["mediaStatus", by, { handle: "fjord", slug: "sjokoladekake", status: "attached" }]]);
  const { version } = (await c.view("packs skribb brief b1")).actions![0]!;
  media = (q) => {
    const page = autocontentMedia(q);
    if ("data" in page.items) page.items.data = page.items.data.map((b) => (b.id === "b1" ? { ...b, status: "attached" } : b));
    return page;
  };
  assert.match((await c.press("packs skribb brief b1", "skipped", { version })).message, /changed since/);
  assert.equal(c.writes.length, 1);
  c.outcome.value = { outcome: "refused" };
  assert.match((await c.press("packs skribb brief b2", "pending")).message, /no such brief/);
});

test("each page says why it can't be read", async () => {
  const cases: [() => never | unknown, RegExp][] = [
    [() => { throw new TypeError("x is not a function"); }, /Skribb can't show/],
    [() => new Promise(() => {}), /No answer in/],
    [() => ({ hello: 1 }), /something else/],
  ];
  for (const [reply, why] of cases) {
    const c = await canary({ puls: reply, synlighet: reply, ki: reply, autocontentMedia: reply });
    for (const command of [LIVE, SEEN, AI, "packs skribb briefs pending", "packs skribb brief b1"]) {
      const v = await c.view(command);
      assert.match(JSON.stringify(v.blocks), why, command);
      assert.deepEqual(actions(v), []);
    }
  }
  const odd = await canary({ puls: () => ({ ...puls(), today: null }), ki: () => ({ ...ki(), siteMove: null }) });
  for (const command of [LIVE, AI]) assert.match(await odd.page(command), /shape this page/, command);
});

test("the commands resolve in the real engine, and odd ones don't open", async () => {
  const engine = resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")));
  for (const q of [LIVE, "packs skribb live --window 3h --show everything --visits all", "packs skribb visibility --days 28 --page guider.frakt", "packs skribb visibility --page front.", AI, "packs skribb briefs all", "packs skribb brief b1"]) {
    const r = engine.resolve(SKRIBB_OPERATIONS, q);
    assert.ok(r.ok && r.command === q, q);
  }
  for (const q of ["packs skribb live --window 9h", "packs skribb visibility --days 14", "packs skribb visibility --page /etc", "packs skribb briefs none"]) assert.equal(engine.resolve(SKRIBB_OPERATIONS, q).ok, false, q);
  assert.match(JSON.stringify(await (await canary()).view("packs skribb visibility --page a..b")), /unknown_command/);
});

test("hostile paths, searches, domains and prompts stay text", async () => {
  const c = await canary({ puls: () => poison(puls()), synlighet: () => poison(synlighet({ page: "/x" })), ki: () => poison(ki()), autocontentMedia: (q: never) => poison(autocontentMedia(q)) });
  for (const command of [LIVE, "packs skribb live --show everything", SEEN, "packs skribb visibility --page x", AI, "packs skribb briefs all", "packs skribb brief b1"]) {
    const html = await c.page(command);
    assert.doesNotMatch(html, /<script>alert|<img|href="javascript|shape this page/i, command);
    assert.match(html, /alert\(1\)/, command);
  }
});
