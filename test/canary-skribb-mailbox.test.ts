/** Skribb's mailbox in the canary: strangers write what's in it, and its buttons send mail. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { actions, canary, facts, poison, rows } from "./skribb-canary.ts";
import { at, kunde, postboks } from "./skribb-ops.ts";

const by = "alice@example.com";

test("each box lists what's in it, with what waits in the others", async () => {
  const { view, page } = await canary();
  const inbox = await view("packs skribb tab mailbox");
  assert.deepEqual(rows(inbox, "Messages").map((r) => [r[0], r[2]]), [
    ["Hjelp med domenet", "Unread"], ["Finner ikke igjen nyhetsbrevet", "Unread, only copy"], ["Takk", "1 reply"], ["Undeliverable", "Read"],
  ]);
  assert.deepEqual(actions(inbox), ["Mark all read"]);
  const boxes = inbox.blocks!.filter((b) => b.kind === "tabs");
  assert.deepEqual(boxes.map((b) => b.items.find((i) => i.active)?.label), ["Mailbox", "Inbox"]);
  assert.deepEqual(boxes[1]!.items.map((i) => i.count), [2, undefined, 1, 1]);
  assert.equal(boxes[0]!.items.find((i) => i.label === "Mailbox")!.count, 3);

  const archive = await view("packs skribb mailbox archive");
  assert.equal(rows(archive, "Archived")[0]![0], "Spørsmål om pris");
  assert.deepEqual(actions(archive), []);
  assert.deepEqual(rows(await view("packs skribb mailbox reports"), "Open reports")[0]!.slice(0, 3), ["Spam or fraud", "https://liv.skribb.no/innlegg", "Open"]);
  assert.deepEqual(rows(await view("packs skribb mailbox addresses"), "Decided")[0]!.slice(0, 3), ["nyheter.skribb.no", "Ola Nordmann", "Declined"]);
  assert.match(await page("packs skribb tab mailbox"), /q=packs\+skribb\+message\+m1/);
  assert.match(await page("packs skribb"), /q=packs\+skribb\+tab\+mailbox/);
});

test("a message shows the letters as written, who wrote them, and only what can be done", async () => {
  const { view, page } = await canary();
  const hub = await view("packs skribb message m1");
  assert.deepEqual([facts(hub).To, facts(hub).Package, facts(hub).Site, facts(hub)["Written on"]], ["The hub's contact form", "mer", "fjord.skribb.no", "/oversikt/domene"]);
  assert.deepEqual(actions(hub), ["Send reply", "Mark read", "Archive"]);
  const html = await page("packs skribb message m1");
  assert.match(html, /Hei,\n\nDomenet mitt virker ikke/);
  assert.match(html, /<textarea name="field_text" rows="6" required maxlength="10000">/);
  assert.match(html, /q=packs\+skribb\+show\+acct-fjord/);
  assert.ok(html.indexOf("Domenet mitt") < html.indexOf("<textarea"), "the reply comes after what it answers");
  assert.match(await page("packs skribb message m2"), /q=packs\+skribb\+customer\+leser%40example\.com/);
  assert.match(await page("packs skribb message m3"), /You, as studio@skribb\.no/);
  const machine = await view("packs skribb message m4");
  assert.deepEqual(actions(machine), ["Archive"]);
  assert.match(facts(machine).Reply!, /machine address/);
  assert.deepEqual(actions(await view("packs skribb message old_1")), ["Send reply", "Move to inbox"]);
  assert.match(facts(await view("packs skribb message gone"))["Couldn't be read"]!, /no such message/);
});

test("a box that can't be read says why, in its place, and nothing is written", async () => {
  const cases: [() => unknown, RegExp][] = [
    [() => { throw new Error("Network connection lost."); }, /Network connection lost/],
    [() => { throw new TypeError("ops.postboks is not a function"); }, /mailbox yet/],
    [() => new Promise(() => {}), /No answer in/],
    [() => ({ ...postboks("innboks"), mail: { error: "D1 timeout" } }), /D1 timeout/],
    [() => ({ hello: 1 }), /something else/],
  ];
  for (const [box, why] of cases) {
    const c = await canary(kunde, box);
    for (const command of ["packs skribb tab mailbox", "packs skribb message m1"]) {
      const v = await c.view(command);
      assert.match(facts(v)["Couldn't be read"]!, why, command);
      assert.deepEqual(actions(v), []);
    }
    assert.equal((await c.press("packs skribb message m1", "reply", { op: "skribb.mail.reply", version: "x", field_text: "Hei" })).ok, false);
    assert.equal(c.writes.length, 0);
  }
});

test("each button is Skribb's own write, as the operator, on the record it was opened for", async () => {
  const c = await canary();
  const text = "Hei Fjord,\r\n\r\nDet er rettet nå.";
  assert.match((await c.press("packs skribb message m1", "reply", { field_text: text, id: "m2" })).message, /The reply is sent/);
  assert.equal((await c.press("packs skribb message m1", "read")).message, "Marked as read.");
  assert.equal((await c.press("packs skribb message m1", "archive")).message, "Archived.");
  assert.equal((await c.press("packs skribb message old_1", "unarchive")).message, "Back in the inbox.");
  assert.equal((await c.press("packs skribb report rep1", "move-handled")).message, "Marked as handled.");
  assert.equal((await c.press("packs skribb report rep2", "move-new")).message, "Reopened.");
  assert.match((await c.press("packs skribb application q1", "grant")).message, /Granted/);
  assert.match((await c.press("packs skribb application q1", "decline", { field_reason: "For vidt." })).message, /Declined/);
  assert.equal((await c.press("packs skribb tab mailbox", "read-all")).message, "Marked 2 as read.");
  assert.deepEqual(c.writes, [
    ["svar", by, { id: "m1", body: "Hei Fjord,\n\nDet er rettet nå." }],
    ["postboksLes", by, { id: "m1" }],
    ["arkiver", by, { id: "m1", arkivert: true }],
    ["arkiver", by, { id: "old_1", arkivert: false }],
    ["rapport", by, { id: "rep1", status: "handled" }],
    ["rapport", by, { id: "rep2", status: "new" }],
    ["innvilgAdresse", by, { id: "q1" }],
    ["avslaAdresse", by, { id: "q1", begrunnelse: "For vidt." }],
    ["postboksLes", by, { id: "m1" }],
    ["postboksLes", by, { id: "m2" }],
  ]);
  const log = await recentActions(c.db.DB, 20);
  assert.equal(log.length, 9);
  assert.doesNotMatch(JSON.stringify(log), /rettet|For vidt|fjord@/, "what was written stays out of the log");
});

test("a reply that's empty, too long, already answered or refused isn't sent twice or silently", async () => {
  let mail = postboks;
  const c = await canary(kunde, (vis) => mail(vis));
  const m1 = "packs skribb message m1";
  assert.match((await c.press(m1, "reply", { field_text: "  " })).message, /required/);
  assert.match((await c.press(m1, "reply", { field_text: "x".repeat(10_001) })).message, /too long: 10001 characters, and 10000/);
  const { version } = (await c.view(m1)).actions!.find((a) => a.id === "reply")!;
  mail = (vis) => {
    const box = postboks(vis);
    if (box.mail && "data" in box.mail) for (const m of box.mail.data) m.replies.push({ id: "r9", body: "Svart", fromLocalPart: "post", createdAt: at(0) });
    return box;
  };
  assert.match((await c.press(m1, "reply", { field_text: "Hei", version })).message, /changed since/);
  assert.equal(c.writes.length, 0);
  c.outcome.value = { outcome: "failed", detail: "Utsendingen feilet." };
  assert.match((await c.press(m1, "reply", { field_text: "Hei" })).message, /didn't go out/);
  c.outcome.value = { outcome: "refused", detail: "Adressen var allerede tatt." };
  assert.match((await c.press("packs skribb application q1", "grant")).message, /promised to someone else/);
  c.outcome.value = { outcome: "refused", detail: "<b>noe nytt</b>" };
  assert.equal((await c.press(m1, "read")).message, "Skribb refused. Nothing changed.");
});

test("hostile mail, reports and applications stay text", async () => {
  const c = await canary(kunde, (vis) => poison(postboks(vis)));
  const boxes = ["tab mailbox", "mailbox archive", "mailbox reports", "mailbox addresses"];
  for (const command of [...boxes, "message m1", "message m3", "message m4", "report rep1", "report rep2", "application q1", "application q2"]) {
    const html = await c.page(`packs skribb ${command}`);
    assert.doesNotMatch(html, /<script>alert|<img|href="javascript|Couldn&#39;t be read/i, command);
    assert.match(html, /alert\(1\)/, command);
  }
});
