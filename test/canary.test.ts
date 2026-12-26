import assert from "node:assert/strict";
import { test } from "node:test";
import { createCanary } from "../src/canary/app.ts";
import { catalog, plain } from "../src/canary/model.ts";

const app = createCanary((commands, q) => commands.find(x => x === q), "demo-token");
const headers = { cookie: "dovre_canary=demo-token" };

test("canary is local, needs a dedicated cookie and refuses all writes", async () => {
  for (const path of ["/", "/api/view", "/canary.css"]) {
    assert.equal((await app.request(path)).status, 404);
    assert.equal((await app.request("https://other.example" + path, { headers })).status, 404);
    assert.equal((await app.request(path, { headers, method: "POST" })).status, 404);
  }
  assert.equal((await app.request("/login?tk=wrong")).status, 404);
  const login = await app.request("/login?tk=demo-token");
  assert.equal(login.status, 303);
  assert.match(login.headers.get("set-cookie")!, /dovre_canary=demo-token;.*HttpOnly.*SameSite=Strict/i);
  assert.equal((await app.request("/", { headers: { cookie: "u_tk=demo-token" } })).status, 404);
});

test("every operation is reachable in both modes and returns its corresponding JSON view", async () => {
  const views = catalog();
  for (const [command, view] of views) {
    const q = new URLSearchParams({ q: command });
    const response = await app.request("/api/view?" + q, { headers });
    assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(view)));
    for (const section of view.sections) for (const row of section.rows) {
      if (row.command) assert.ok(views.has(row.command), row.command);
    }
    for (const mode of ["terminal", "workspace"]) {
      q.set("mode", mode);
      const page = await app.request("/?" + q, { headers });
      assert.equal(page.status, 200);
      const out = await page.text();
      assert.ok(out.includes('data-terminal="' + (mode === "terminal") + '"'));
      assert.ok(out.includes("q=" + encodeURIComponent(command).replaceAll("%20", "+") + "&amp;mode=" + (mode === "terminal" ? "workspace" : "terminal")));
    }
  }
  assert.match(plain(views.get("packs tasks show FJ-82")!), /Check the mobile menu/);
  assert.equal((await app.request("/api/view?q=unknown", { headers })).status, 400);
});
