// Writes' clicks (dovre#104): a Post by default; a kind set to ask twice on Settings draws a Confirm.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Pack, PACK_API } from "../src/packs/types.ts";
import { BulkBar, Confirm, ConfirmSubmit, html } from "../src/ui/kit.ts";
import { SCRIPT } from "../src/ui/app.js.ts";
import { WRITES, writeKinds } from "../src/writes.ts";
import { signedIn, snapshot } from "./helpers.ts";

const probe: Pack = {
  manifest: { api: PACK_API, id: "probe", name: "Probe", description: "", domain: "personal" },
  routes: (app, ctx) =>
    app.get("/probe", (c) =>
      ctx.page(c, {
        title: "Probe",
        body: html`${[
          Confirm({ kind: "deploy.approve", action: "/a", label: "Approve", question: "Approve?" }),
          Confirm({ kind: "todo.delete", action: "/d", label: "Delete", question: "Delete?" }),
          Confirm({ action: "/n", label: "None", question: "No kind?" }),
        ]}`,
      }),
    ),
};

test("writes: one click by default; ticked kinds ask twice; unnamed writes take one click", async () => {
  const { app, get } = signedIn(snapshot(), {}, { packs: [probe] });
  const before = await (await get("/probe")).text();
  assert.equal((before.match(/<details class="confirm">/g) ?? []).length, 0);
  assert.match(before, /<form class="post" method="post" action="\/d">/, "deleting too: one click until I say");

  const settings = await (await get("/settings/writes")).text();
  assert.match(settings, /id="writes"/);
  assert.match(settings, /name="twice" value="deploy.approve"/);
  assert.match(settings, /name="twice" value="todo.delete"/, "every kind can be ticked");

  const save = (body: string, origin = "http://localhost") =>
    app.request("http://localhost/settings/writes", { method: "POST", headers: { cookie: "u_tk=test-token", origin, "content-type": "application/x-www-form-urlencoded" }, body });
  assert.equal((await save("twice=todo.delete&twice=made.up")).status, 303);
  const after = await (await get("/probe")).text();
  assert.match(after, /<form class="post" method="post" action="\/a">/, "approve: one click");
  assert.match(after, /<details class="confirm"><summary>Delete/, "delete: ticked, asks twice");
  assert.match(after, /<form class="post" method="post" action="\/n">/, "no kind: one click");
  assert.match(await (await get("/settings/writes")).text(), /value="todo.delete" checked/);

  assert.equal((await save("", "https://evil.example")).status, 403, "only from this app");
  assert.equal((await save("")).status, 303);
  assert.equal(((await (await get("/probe")).text()).match(/<details class="confirm">/g) ?? []).length, 0, "untick: one click again");
});

test("writes: outside a request (no choices), Confirm is one click", () => {
  assert.match(String(Confirm({ kind: "deploy.approve", action: "/a", label: "A", question: "Q" })), /<form class="post"/);
  assert.equal(new Set(WRITES.map((w) => w.kind)).size, WRITES.length, "kinds are unique");
});

test("writes: ConfirmSubmit posts its own name and value, so a form can have two", () => {
  assert.equal(String(ConfirmSubmit({ kind: "x.send", label: "Send", question: "Q", name: "then", value: "stay", primary: true })), '<button type="submit" name="then" value="stay" class="primary" data-undo>Send</button>');
  assert.equal(String(ConfirmSubmit({ label: "Go", question: "Q" })), '<button type="submit">Go</button>');
  assert.match(String(ConfirmSubmit({ label: "Go", question: "Q", name: "a", value: '"><x>' })), /value="&quot;&gt;&lt;x&gt;"/);
});

const shop: Pack = {
  manifest: { api: PACK_API, id: "shop", name: "Shop", description: "", domain: "personal" },
  writes: [
    { kind: "refund", label: "Refund an order" },
    { kind: "wipe", label: "Delete a customer" },
    { kind: "Bad Kind", label: "Dropped" },
    { kind: "refund", label: "A repeat, dropped" },
  ],
  routes: (app, ctx) => {
    app.get("/shop", (c) =>
      ctx.page(c, {
        title: "Shop",
        body: html`${[
          Confirm({ kind: "shop.refund", action: "/shop/r", label: "Refund", question: "Refund?" }),
          Confirm({ kind: "shop.wipe", action: "/shop/w", label: "Wipe", question: "Wipe?" }),
        ]}`,
      }),
    );
    // A preview: a POST that answers with a page whose submit is a write.
    app.post("/shop/preview", (c) => ctx.page(c, { title: "Preview", body: html`<form method="post" action="/shop/w">${ConfirmSubmit({ kind: "shop.wipe", label: "Wipe it", question: "Wipe?" })}</form>` }));
  },
};

test("writes: a pack's own kinds (dovre#104) are on Settings under its name and ask twice when ticked", async () => {
  const kinds = writeKinds([shop]);
  assert.deepEqual(kinds.slice(WRITES.length), [
    { kind: "shop.refund", label: "Refund an order", group: "Shop" },
    { kind: "shop.wipe", label: "Delete a customer", group: "Shop" },
  ]);
  const { app, get } = signedIn(snapshot(), {}, { packs: [shop] });
  const settings = await (await get("/settings/writes")).text();
  assert.match(settings, /<legend>Shop<\/legend><label class="write-row"><input type="checkbox" name="twice" value="shop.refund">/);
  assert.match(settings, /value="shop.wipe"/);
  const save = (body: string) =>
    app.request("http://localhost/settings/writes", { method: "POST", headers: { cookie: "u_tk=test-token", origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" }, body });
  assert.equal((await save("twice=shop.wipe&twice=other.refund")).status, 303);
  const page = await (await get("/shop")).text();
  assert.match(page, /<form class="post" method="post" action="\/shop\/r">/, "refund: one click");
  assert.match(page, /<details class="confirm"><summary>Wipe/, "wipe: ticked, asks twice");
  const preview = await (await app.request("http://localhost/shop/preview", { method: "POST", headers: { cookie: "u_tk=test-token", origin: "http://localhost" } })).text();
  assert.match(preview, /<details class="confirm"><summary>Wipe it…/, "a page a POST answers with asks twice too");
});

test("writes: a cmd names the write for Ctrl K (API 2.15), escaped, on whatever is pressed first", () => {
  assert.equal(String(ConfirmSubmit({ label: "Go", question: "Q", cmd: "Go: T-1" })), '<button type="submit" data-cmd="Go: T-1">Go</button>');
  assert.match(String(Confirm({ action: "/x", label: "Approve", question: "Q", cmd: '"><x>' })), /<button type="submit" data-cmd="&quot;&gt;&lt;x&gt;">Approve<\/button>/);
  assert.equal(String(Confirm({ action: "/x", label: "Approve", question: "Q" })).includes("data-cmd"), false);
});

test("writes: one-click verified writes emit data-undo; unnamed and ask-twice writes do not", async () => {
  assert.match(String(Confirm({ kind: "deploy.approve", action: "/a", label: "Approve", question: "Q" })), /data-undo/);
  assert.doesNotMatch(String(Confirm({ action: "/a", label: "Approve", question: "Q" })), /data-undo/);
  assert.doesNotMatch(String(ConfirmSubmit({ label: "Go", question: "Q" })), /data-undo/);
  const bulk = String(BulkBar({
    id: "b",
    action: "/b",
    label: "Bulk",
    buttons: [
      { name: "op", value: "ok", label: "Apply", question: "Apply?", kind: "x.apply" },
      { name: "op", value: "plain", label: "Plain", question: "Plain?" },
    ],
  }));
  assert.match(bulk, /name="op" value="ok" data-undo>Apply<\/button>/);
  assert.match(bulk, /name="op" value="plain">Plain<\/button>/);

  const { app, get } = signedIn(snapshot(), {}, { packs: [probe] });
  await app.request("http://localhost/settings/writes", {
    method: "POST",
    headers: { cookie: "u_tk=test-token", origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: "twice=todo.delete",
  });
  const page = await (await get("/probe")).text();
  assert.match(page, /action="\/a"><button type="submit" data-undo>Approve<\/button>/);
  assert.match(page, /<details class="confirm"><summary>Delete…<\/summary>[\s\S]*?<button type="submit">Delete<\/button>/);
  assert.doesNotMatch(page, /action="\/n"><button type="submit"[^>]*data-undo/);

  assert.match(SCRIPT, /data-undo/);
  assert.match(SCRIPT, /function holdWrite\(/);
  new Function(SCRIPT.replace(/^/, "return;\n"));
});
