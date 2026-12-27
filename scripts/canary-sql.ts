// Local SQL playground. Only synthetic rows, discarded when the server stops.
import { serve } from "@hono/node-server";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { openDb } from "../src/db.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { localTokenAuth } from "../src/canary/auth.ts";
import { workspace } from "../src/canary/pack.ts";
import { composePlugins, createDbPluginBundle } from "../src/canary/plugins.ts";
import { sqlQueryAction } from "../src/canary/plugins/db-runner.ts";
import { resolver } from "../src/canary/resolve.ts";

const { DB } = openDb({ path: ":memory:", dir: new URL("./sql-playground/", import.meta.url) });
const audit = openDb({ path: ":memory:" });
const wasm = (name: string) => new WebAssembly.Module(readFileSync("dist/canary/" + name + ".wasm"));
const db = createDbPluginBundle({ db: DB, wasm: wasm("db"), tableWasm: wasm("table") });
const plugins = composePlugins([db.plugin]);
const packs = plugins.packsFor({ now: Date.now() });
const pack = packs.find(p => p.id === "db")!;
const load = pack.loadView!;
pack.loadView = async (command, base) => {
  const opened = await load(command, base);
  if (opened && command === "packs db query") {
    opened.view.actions = [sqlQueryAction("db", { defaultSql: "SELECT o.id, o.total FROM orders o JOIN" })];
  }
  return opened;
};
const views = workspace("SQL playground", packs, () => [
  { command: "now", title: "Now", summary: "Sample shop", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "Sample shop", layout: "overview", sections: [] },
]);
const token = randomUUID();
const auth = localTokenAuth(token);
const app = createWorkspaceApp(resolver(wasm("resolve")), {
  ...auth,
  async authenticate(request, url) {
    const result = await auth.authenticate(request, url);
    return result.kind === "login" ? { ...result, redirect: "/?q=packs+db+query" } : result;
  },
}, views, undefined, { db: audit.DB, handle: db.handleAction }, undefined, undefined, plugins.surfaces, [db.plugin]);
serve({ fetch: app.fetch, hostname: "127.0.0.1", port: Number(process.env.CANARY_PORT) || 4851 },
  ({ port }) => console.log("http://127.0.0.1:" + port + "/login?tk=" + token));
