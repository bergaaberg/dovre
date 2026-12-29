import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCK_LIMITS, type Block, validateActions, validateBlocks } from "../src/canary/blocks.ts";
import { createPackUi, plain, recordId } from "../src/canary/pack-ui.ts";

const ui = createPackUi("notes");
const HOSTILE = ["<script>alert(1)</script>", "<img src=x onerror=1>", "javascript:alert(1)", "data : x", "a style = b", "a\u202eb\u0000c", "<<b>", "x".repeat(5000), "", "  \n ", "😀".repeat(400)];

test("text from anywhere makes blocks that are accepted, whatever it says", () => {
  for (const text of HOSTILE) {
    const items = [{ id: text, text }];
    const blocks: Block[] = ui.blocks([
      ui.table({ title: text, items, id: (i) => i.id, opens: (i) => i.id, columns: [{ label: text, value: (i) => i.text }, { label: "Tone", value: (i) => ({ text: i.text, tone: "bad" }), num: true, minor: true }], empty: text }),
      ui.facts(text, [{ label: text, value: text, mono: true, opens: text }]),
      ui.metrics(text, [{ label: text, value: text, note: text }]),
      ui.bar(text, [{ label: text, value: 1 }]),
      ui.chart({ title: text, items: [1, 2], label: () => text, series: [{ label: text, value: (n) => n }], unit: text || "x" }),
      ui.board({ title: text, columns: [{ title: text, items, empty: text }], id: (i) => i.id, card: (i) => ({ title: i.text, note: i.text, meta: [i.text], opens: i.id }) }),
      ui.stream({ id: text, title: text, thread: true, items: [{ id: text, from: text, text, when: text }], empty: text }),
      ui.markdown(text, text, text),
      ui.section(text, [ui.facts(undefined, [{ label: "A", value: 1 }])], text),
    ]);
    assert.doesNotThrow(() => validateBlocks(blocks), JSON.stringify(text.slice(0, 30)));
    const act = ui.act("done", { id: text, label: text, question: text, version: text, fields: [ui.field.pick("kind", { a: text }), ui.field.text("title", { label: text, placeholder: text })], target: { id: 1 } });
    const { do: _do, ...rest } = act;
    assert.doesNotThrow(() => validateActions([{ ...rest, op: "notes.done", writeKind: "notes.done" }]), JSON.stringify(text.slice(0, 30)));
  }
});

test("what looks like markup keeps its words, and ordinary text is left alone", () => {
  assert.equal(plain("Fix <Button> in List<T>"), "Fix ‹Button› in List‹T›");
  assert.equal(plain("a < b, 3 > 2 & c"), "a < b, 3 > 2 & c");
  assert.equal(plain("Clean up data: nulls"), "Clean up data∶ nulls");
  assert.equal(plain("Blåbær – ØÆÅ"), "Blåbær – ØÆÅ");
  const cut = plain("😀".repeat(100), 10);
  assert.ok(cut.length <= 10 && cut.endsWith("…") && cut.isWellFormed());
});

test("ids are kept when a command can carry them, and never meet when it can't", () => {
  for (const id of ["N-1", "42", "abc"]) assert.equal(recordId(id), id);
  const odd = ["o/a#1", "o/a-1", "o a 1", "æ", "ø", "", "-", "x".repeat(65), "x".repeat(66)].map(recordId);
  assert.equal(new Set(odd).size, odd.length);
  for (const id of odd) assert.match(id, /^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/);
  assert.equal(ui.link("o/a#1"), `packs notes show ${ui.record({ id: "o/a#1", title: "A", group: "All" }).id}`);
});

test("a list that's too long is cut and says so", () => {
  const items = Array.from({ length: 250 }, (_, i) => i);
  const table = ui.table({ title: "Rows", items, id: (i) => i, columns: [{ label: "N", value: (i) => i, num: true }] });
  assert.ok(table.kind === "table" && table.rows.length === BLOCK_LIMITS.maxTableRows);
  assert.equal(table.title, "Rows (first 200 of 250)");
  const chart = ui.chart({ title: "Days", items, label: String, series: [{ label: "N", value: (i) => i }] });
  assert.ok(chart?.kind === "chart" && chart.labels.at(-1) === "249", "a chart keeps the newest");
  assert.equal(chart.title, "Days (last 60 of 250)");
  const long = ui.table({ title: "T".repeat(300), items, id: (i) => i, columns: [{ label: "N", value: (i) => i }] });
  assert.match(long.title!, /… \(first 200 of 250\)$/);
  assert.doesNotThrow(() => validateBlocks([long]));
});

test("what isn't there is left out, and zero is still a value", () => {
  assert.deepEqual(ui.blocks([false, null, undefined, ui.markdown("a", " \n")]), []);
  assert.equal(ui.chart({ items: [1], label: String, series: [] }), undefined);
  const facts = ui.facts(undefined, [false, { label: "Zero", value: 0 }, { label: "None", value: null }]);
  assert.deepEqual(facts.kind === "properties" && facts.fields.map((f) => f.value), ["0", "—"]);
});

test("a form starts with the text as it is, and never with a shortened one", () => {
  const notes = "Line <b>\n\tdata: x\n" + "y".repeat(5000);
  const check = (field: ReturnType<typeof ui.field.text>) => validateActions([{ id: "a", op: "a.b", writeKind: "a.b", label: "A", question: "A?", version: "1", fields: [field] }])[0].fields![0].defaultValue;
  assert.equal(check(ui.field.area("notes", { value: notes, max: 12_000 })), notes);
  assert.equal(check(ui.field.text("title", { value: "Fix <Button>" })), "Fix <Button>");
  assert.throws(() => check(ui.field.text("title", { value: "x".repeat(201), max: 200 })), /too long/);
  assert.throws(() => check(ui.field.text("title", { value: "two\nlines" })), /Control character/);
});
