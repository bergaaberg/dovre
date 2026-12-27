/** Skribb's email in the canary: delivery per window, blocked addresses, mail that came in, and the sample mails. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { actions, canary, facts, poison, rows } from "./skribb-canary.ts";
import { epost, kunde, postboks, statusPage } from "./skribb-ops.ts";

const TAB = "packs skribb tab email";
const titled = (html: string, title: string) => html.includes(`<h2>${title}</h2>`);

test("delivery shows the totals, the errors, and all three ways to split it", async () => {
  const { view, page } = await canary();
  const v = await view(TAB);
  const totals = v.blocks!.find((b) => b.kind === "metrics" && b.title === "Delivery");
  assert.ok(totals?.kind === "metrics");
  assert.deepEqual(totals.items.map((i) => [i.label, i.value]).slice(0, 4), [["Sent", "900"], ["Retried", "100"], ["Given up", "2"], ["To a blocked address", "3"]]);
  assert.match(JSON.stringify(totals), /About 0\.85 NOK/);
  assert.deepEqual(rows(v, "By type of mail")[0], ["newsletter", "700", "13%", "2", "100", "0", "0", "0", "1.2 s"]);
  assert.deepEqual(rows(v, "By publication").map((r) => r[0]), ["fjord", "ukjent"]);
  assert.deepEqual(rows(v, "By the recipient's provider").map((r) => r[0]), ["gmail.com", "online.no"]);
  assert.deepEqual(rows(v, "Commonest errors"), [["550 mailbox unavailable", "newsletter", "7"]]);
  assert.deepEqual(actions(v), []);
  assert.match(await page(TAB), /q=packs\+skribb\+show\+acct-fjord/, "a publication opens its account");
});

test("each window asks Skribb for its own hours", async () => {
  const hours: number[] = [];
  const { view } = await canary(kunde, postboks, statusPage, (h) => { hours.push(h); return epost(h); });
  for (const command of ["packs skribb email hour", TAB, "packs skribb email week", "packs skribb email month"]) {
    const v = await view(command);
    const windows = v.blocks!.find((b) => b.kind === "tabs" && b.title === "Window");
    assert.ok(windows?.kind === "tabs");
    assert.equal(windows.items.filter((i) => i.active).length, 1);
  }
  assert.deepEqual(hours, [1, 24, 168, 720]);
});

test("a blocked address opens the customer, where it's unblocked", async () => {
  const c = await canary();
  const v = await c.view(TAB);
  assert.deepEqual(rows(v, "Blocked addresses, the latest 1 of 41")[0]!.slice(0, 3), ["fjord@example.com", "hard bounce", "3"]);
  assert.match(await c.page(TAB), /q=packs\+skribb\+customer\+fjord%40example\.com/);
  assert.ok(actions(await c.view("packs skribb customer fjord@example.com")).includes("Unblock email"));
  assert.deepEqual(rows(v, "Came in to skribb.no").map((r) => r.slice(0, 4)), [
    ["svar@skribb.no (fjord)", "Forwarded", "leser@example.com", "Reply"],
    ["hei@skribb.no", "Failed: Timeout", "noen@example.com", "Unknown recipient"],
  ]);
});

test("the sample mails: a table per kind, and one mail with its examples", async () => {
  const c = await canary();
  const list = await c.view("packs skribb samples");
  assert.deepEqual(rows(list, "Website"), [["Månedsrapport", "Writer", "2"]]);
  assert.deepEqual(rows(list, "framtid"), [["Ny", "noen", "1"]], "a kind this page doesn't know shows under its own name");
  const one = await c.view("packs skribb sample monthly-report --example rolig");
  assert.equal(one.title, "Månedsrapport");
  assert.equal(facts(one).Subject, "En rolig oktober");
  assert.match(JSON.stringify(one.blocks), /Her er oktober\./);
  assert.ok(c.asked.includes('{"id":"monthly-report","eksempel":"rolig"}'));
  assert.equal(facts(await c.view("packs skribb sample welcome"))["Sent as"], "Text only");
  assert.match(facts(await c.view("packs skribb sample borte"))["Couldn't be read"]!, /no such mail/);
});

test("what can't be read says so, a part at a time", async () => {
  const c = await canary(kunde, postboks, statusPage, () => ({ ...epost(), delivery: null, suppressions: { error: "D1 is down" }, inbound: { data: [] } }));
  const html = await c.page(TAB);
  assert.match(html, /no analytics token/);
  assert.match(html, /D1 is down/);
  assert.match(html, /Nothing in this window\./);
  const quiet = { ...epost(), delivery: { data: { totals: { sent: 0, retried: 0, dead: 0, suppressed: 0, deferred: 0, other: 0 }, byKind: [], byTenant: [], byProvider: [], errors: [], byVia: { cloudflare: { sent: 0, costOre: 0 }, ses: { sent: 0, costOre: 0 } } } } };
  assert.match(await (await canary(kunde, postboks, statusPage, () => quiet)).page(TAB), /No mail in this window/);
  const cases: [() => unknown, RegExp][] = [
    [() => { throw new TypeError("ops.epost is not a function"); }, /email figures yet/],
    [() => new Promise(() => {}), /No answer in/],
    [() => ({ hello: 1 }), /something else/],
    [() => ({ ...epost(), delivery: { data: {} } }), /shape this page/],
  ];
  for (const [email, why] of cases) assert.match(JSON.stringify((await (await canary(kunde, postboks, statusPage, email)).view(TAB)).blocks), why);
});

test("hostile addresses, errors and publications stay text", async () => {
  const c = await canary(kunde, postboks, statusPage, () => poison(epost()));
  const html = await c.page(TAB);
  assert.ok(titled(html, "By type of mail"));
  assert.doesNotMatch(html, /<script>alert|<img|href="javascript/i);
  assert.match(html, /alert\(1\)/);
});
