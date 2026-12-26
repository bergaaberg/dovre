import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { isLocal, sameSecret } from "../access.ts";
import { CANARY_STYLE } from "../ui/style.ts";
import { navigation } from "./navigation.ts";
import { viewFor } from "./pack.ts";
import { catalog } from "./model.ts";
import type { resolver } from "./resolve.ts";
import { canaryPage } from "./view.ts";

/** Local only, including when testing via workerd. Never uses the production login cookie. */
export function createCanary(resolve: ReturnType<typeof resolver>, token: string, views = catalog()) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (!isLocal(c.req.raw) || !["GET","HEAD"].includes(c.req.method)) return c.notFound();
    if (c.req.path === "/login" && sameSecret(c.req.query("tk"), token)) {
      setCookie(c, "dovre_canary", token, { httpOnly: true, sameSite: "Strict", path: "/" });
      return c.redirect("/", 303);
    }
    if (!sameSecret(getCookie(c, "dovre_canary"), token)) return c.notFound();
    await next();
  });
  app.get("/canary.js", c => c.body(navigation, 200, { "Content-Type": "text/javascript; charset=utf-8" }));
  app.get("/canary.css", c => c.body(CANARY_STYLE, 200, { "Content-Type": "text/css; charset=utf-8" }));
  for (const path of ["/", "/api/view"]) {
    app.get(path, c => {
      const command = resolve(views.routes, c.req.query("q") ?? "now");
      const view = command ? viewFor(views, command) : undefined;
      if (path === "/api/view") return view ? c.json(view) : c.json({ error: "Unknown command" }, 400);
      return c.html(canaryPage(views, view ?? views.get("help")!, !view || c.req.query("mode") === "terminal", !view, c.req.query("from")), view ? 200 : 400);
    });
  }
  return app;
}
