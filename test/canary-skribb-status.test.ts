/** Skribb's public status page in the canary: what's announced, and the buttons that publish. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { actions, canary, facts, poison, rows } from "./skribb-canary.ts";
import { kunde, postboks, statusPage } from "./skribb-ops.ts";

const by = "alice@example.com";
const RUN = "packs skribb incident 2026-12-27-run";
const OLD = "packs skribb incident 2026-12-01-old";
const NEW = "packs skribb announce";

test("the tab says what's announced, how the suppliers measure, and where to write a new one", async () => {
  const { view, page } = await canary();
  const v = await view("packs skribb tab status");
  assert.equal(facts(v).Announced, "1 running incident");
  assert.equal(facts(v).Suppliers, "1 of 2 not normal");
  assert.deepEqual(rows(v, "Running")[0]!.slice(0, 3), ["Innlogging henger", "Nede", "skribb.no, Norid"]);
  assert.deepEqual(rows(v, "Suppliers, as the page measures them"), [["Stripe", "Normal"], ["Norid", "Down"]]);
  assert.deepEqual(rows(v, "Resolved")[0]!.slice(0, 3), ["Treg e-post", "Redusert", "Top of the page only"]);
  assert.deepEqual(actions(v), []);
  const html = await page("packs skribb tab status");
  assert.match(html, /q=packs\+skribb\+announce/);
  assert.match(html, /q=packs\+skribb\+incident\+2026-12-27-run/);
  assert.doesNotMatch(html, /javascript:/);
});

test("an incident shows its messages newest first, and what fits where it stands", async () => {
  const { view, page } = await canary();
  const html = await page(RUN);
  assert.ok(html.indexOf("Fortsatt nede.") < html.indexOf("Vi ser på det."));
  assert.deepEqual(actions(await view(RUN)), ["Publish message", "Mark resolved", "Delete"]);
  assert.deepEqual(actions(await view(OLD)), ["Reopen", "Delete"]);
  assert.equal(html.match(/class="confirm"/g)?.length, 3, "everything public is asked about first");
  assert.match(facts(await view("packs skribb incident gone"))["Couldn't be read"]!, /no such incident/);
  const form = await page(NEW);
  assert.match(form, /name="field_title"[^>]* required maxlength="120"/);
  assert.match(form, /<option value="redusert" selected>/);
  assert.equal(form.match(/type="checkbox" name="field_service_/g)?.length, 3);
  assert.match(form, /Already running/);
});

test("each button is Skribb's own write, as the operator, with only what was ticked", async () => {
  const c = await canary();
  const said = await c.press(NEW, "publish", { field_title: "Nede", field_severity: "nede", field_service_0: "on", field_service_2: "on", field_text: "Vi ser på det.", service_1: "on; hub" });
  assert.equal(said.message, "Published. It's on status.skribb.no within the minute.");
  assert.equal(said.command, "packs skribb tab status");
  await c.press(NEW, "publish", { field_title: "Alt er nede", field_severity: "nede" });
  assert.equal((await c.press(RUN, "update", { field_text: "Oppe igjen.\r\nSnart." })).command, RUN);
  await c.press(RUN, "resolve", {});
  await c.press(OLD, "reopen");
  assert.equal((await c.press(OLD, "delete")).command, "packs skribb tab status");
  assert.deepEqual(c.writes, [
    ["nyHendelse", by, { tittel: "Nede", alvorlighet: "nede", tjenester: ["hub", "norid"], melding: "Vi ser på det." }],
    ["nyHendelse", by, { tittel: "Alt er nede", alvorlighet: "nede", tjenester: [], melding: "" }],
    ["oppdaterHendelse", by, { id: "2026-12-27-run", melding: "Oppe igjen.\nSnart." }],
    ["losHendelse", by, { id: "2026-12-27-run", melding: "" }],
    ["gjenapneHendelse", by, { id: "2026-12-01-old" }],
    ["slettHendelse", by, { id: "2026-12-01-old" }],
  ]);
  assert.equal((await recentActions(c.db.DB, 20)).length, 6);
  const landed = await (await c.app.request("https://canary.example.com/?q=packs+skribb+tab+status&act=ok&msg=Published.")).text();
  assert.match(landed, /role="status"[^>]*>Published\./, "a page without actions still says what happened");
});

test("nothing is published from a form that's incomplete, out of date or refused", async () => {
  let page = statusPage;
  const c = await canary(kunde, postboks, () => page());
  assert.match((await c.press(NEW, "publish", { field_title: " ", field_severity: "nede" })).message, /Headline is required/);
  assert.match((await c.press(NEW, "publish", { field_title: "x".repeat(121), field_severity: "nede" })).message, /too long/);
  assert.match((await c.press(NEW, "publish", { field_title: "Nede", field_severity: "katastrofe" })).message, /Invalid choice/);
  assert.match((await c.press(RUN, "update", { field_text: "" })).message, /required/);
  const { version } = (await c.view(NEW)).actions![0]!;
  page = () => {
    const p = statusPage();
    if (p.incidents && "data" in p.incidents) p.incidents.data.unshift({ ...p.incidents.data[0]!, id: "2026-12-27-two" });
    return p;
  };
  assert.match((await c.press(NEW, "publish", { field_title: "Nede", field_severity: "nede", version })).message, /changed since/, "a second press doesn't publish it twice");
  assert.equal(c.writes.length, 0);
  c.outcome.value = { outcome: "refused", detail: "Ingen hendelse med den iden." };
  const gone = await c.press(OLD, "delete");
  assert.match(gone.message, /isn't there any more/);
  assert.equal(gone.command, OLD, "a refusal stays where it was pressed");
});

test("a status page that can't be read says why, and offers no buttons", async () => {
  const cases: [() => unknown, RegExp][] = [
    [() => { throw new TypeError("ops.status is not a function"); }, /status page yet/],
    [() => new Promise(() => {}), /No answer in/],
    [() => ({ hello: 1 }), /something else/],
    [() => ({ ...statusPage(), incidents: null }), /STATUS_INCIDENTS/],
    [() => ({ ...statusPage(), incidents: { error: "KV timeout" } }), /KV timeout/],
  ];
  for (const [status, why] of cases) {
    const c = await canary(kunde, postboks, status);
    for (const command of ["packs skribb tab status", NEW, RUN]) {
      const v = await c.view(command);
      assert.match(JSON.stringify(v.blocks), why, command);
      assert.deepEqual(actions(v), []);
    }
    assert.doesNotMatch(await c.page("packs skribb tab status"), /Write a new incident/);
  }
});

test("hostile incidents and suppliers stay text", async () => {
  const c = await canary(kunde, postboks, () => poison(statusPage()));
  for (const command of ["packs skribb tab status", RUN, OLD, NEW]) {
    const html = await c.page(command);
    assert.doesNotMatch(html, /<script>alert|<img|href="javascript|Couldn&#39;t be read/i, command);
    assert.match(html, /alert\(1\)/, command);
  }
});
