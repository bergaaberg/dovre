import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { strictOrigin } from "../strict.ts";
import type { RexDesk } from "./rex.ts";
import { getCookie, setCookie } from "hono/cookie";
import { isLocal, sameSecret } from "../access.ts";
import { CANARY_STYLE } from "../ui/style.ts";
import { navigation } from "./navigation.ts";
import { viewFor } from "./pack.ts";
import { catalog } from "./model.ts";
import type { resolver } from "./resolve.ts";
import { canaryPage } from "./view.ts";

/** Local only, including when testing via workerd. Never uses the production login cookie. */
export function createCanary(resolve: ReturnType<typeof resolver>, token: string, initial = catalog(), desk?: RexDesk) {
  const app = new Hono<{ Variables: { clicks: Map<string, string> } }>();
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const action = desk && c.req.method === "POST" && c.req.path === "/rex";
    if (!isLocal(c.req.raw) || (!action && !["GET","HEAD"].includes(c.req.method))) return c.notFound();
    if (c.req.path === "/login" && sameSecret(c.req.query("tk"), token)) {
      setCookie(c, "dovre_canary", token, { httpOnly: true, sameSite: "Strict", path: "/" });
      return c.redirect("/", 303);
    }
    if (!sameSecret(getCookie(c, "dovre_canary"), token)) return c.notFound();
    await next();
  });
  if (desk) {
    app.use("*", contextStorage(), async (c, next) => {
      // no-referrer makes Chromium send Origin: null for form posts. Keep login URLs private.
      if (c.req.path === "/") c.header("Referrer-Policy", "same-origin");
      c.set("clicks", new Map([["agents.rex", "twice"]]));
      await next();
    });
    app.post("/rex", strictOrigin, async c => {
      if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded")) return c.notFound();
      const data = new URLSearchParams(await c.req.text());
      const ok = await desk.act(data.get("command") ?? "", data.get("version") ?? "", data.get("agent") ?? "");
      const query = new URLSearchParams({ q: "packs agents", rex: ok ? "opened" : "unavailable" });
      if (data.get("mode") === "terminal") query.set("mode", "terminal");
      return c.redirect("/?" + query, 303);
    });
  }
  app.get("/canary.js", c => c.body(navigation, 200, { "Content-Type": "text/javascript; charset=utf-8" }));
  app.get("/canary.css", c => c.body(CANARY_STYLE, 200, { "Content-Type": "text/css; charset=utf-8" }));
  for (const path of ["/", "/api/view"]) {
    app.get(path, c => {
      const views = desk?.current() ?? initial;
      const command = resolve(views.routes, c.req.query("q") ?? "now");
      const view = command ? viewFor(views, command) : undefined;
      if (path === "/api/view") return view ? c.json(view) : c.json({ error: "Unknown command" }, 400);
      return c.html(canaryPage(views, view ?? views.get("help")!, !view || c.req.query("mode") === "terminal", !view, c.req.query("from"), desk && c.req.query("rex")), view ? 200 : 400);
    });
  }
  return app;
}
