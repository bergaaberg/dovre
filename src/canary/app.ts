import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { strictOrigin } from "../strict.ts";
import type { RexDesk } from "./rex.ts";
import { getCookie, setCookie } from "hono/cookie";
import { isLocal, sameSecret } from "../access.ts";
import { CANARY_STYLE } from "../ui/style.ts";
import { dispatchCanaryAction, type CanaryActionConfig } from "./actions.ts";
import { attachCanaryEvents } from "./live-events.ts";
import { navigation } from "./navigation.ts";
import { completeFallback } from "./operations.ts";
import { viewFor } from "./pack.ts";
import { catalog } from "./model.ts";
import type { CommandEngine } from "./resolve.ts";
import { canaryPage, normalizeSkin } from "./view.ts";

type ResolverFn = CommandEngine | ((routes: string[], input: string) => string | undefined);

/** Local only, including when testing via workerd. Never uses the production login cookie. */
export function createCanary(
  resolve: ResolverFn,
  token: string,
  initial = catalog(),
  desk?: RexDesk,
  act?: CanaryActionConfig,
) {
  const app = new Hono<{ Variables: { clicks: Map<string, string> } }>();
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const isRexPost = desk && c.req.method === "POST" && c.req.path === "/rex";
    const isActPost = act && c.req.method === "POST" && c.req.path === "/act";
    const action = isRexPost || isActPost;
    if (!isLocal(c.req.raw) || (!action && !["GET","HEAD"].includes(c.req.method))) return c.notFound();
    if (c.req.path === "/login" && sameSecret(c.req.query("tk"), token)) {
      setCookie(c, "dovre_canary", token, { httpOnly: true, sameSite: "Strict", path: "/" });
      return c.redirect("/", 303);
    }
    if (!sameSecret(getCookie(c, "dovre_canary"), token)) return c.notFound();
    await next();
  });
  if (desk || act) {
    app.use("*", contextStorage(), async (c, next) => {
      // no-referrer makes Chromium send Origin: null for form posts. Keep login URLs private.
      if (c.req.path === "/") c.header("Referrer-Policy", "same-origin");
      const clicks = new Map<string, string>([["agents.rex", "twice"]]);
      for (const [k, v] of act?.clicks ?? []) clicks.set(k, v);
      c.set("clicks", clicks);
      await next();
    });
  }
  if (desk) {
    app.post("/rex", strictOrigin, async c => {
      if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded")) return c.notFound();
      const data = new URLSearchParams(await c.req.text());
      const ok = await desk.act(data.get("command") ?? "", data.get("version") ?? "", data.get("agent") ?? "");
      const query = new URLSearchParams({ q: "packs agents", rex: ok ? "opened" : "unavailable" });
      if (data.get("mode") === "terminal") query.set("mode", "terminal");
      return c.redirect("/?" + query, 303);
    });
  }
  if (act) {
    app.post("/act", strictOrigin, async c => {
      if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded")) return c.notFound();
      const views = desk?.current() ?? initial;
      const data = new URLSearchParams(await c.req.text());
      const result = await dispatchCanaryAction(views, data, act.handle, { db: act.db });
      if (result.redirect && result.redirect.startsWith("/")) return c.redirect(result.redirect, 303);
      const query = new URLSearchParams({
        q: result.command ?? "now",
        act: result.ok ? "ok" : "err",
        msg: result.message.slice(0, 200),
      });
      const skin = normalizeSkin(data.get("skin") ?? undefined);
      if (skin !== "editorial") query.set("skin", skin);
      const from = data.get("from");
      if (from) query.set("from", from);
      return c.redirect("/?" + query, 303);
    });
  }
  if (desk?.hub) attachCanaryEvents(app, desk.hub);
  app.get("/canary.js", c => c.body(navigation, 200, { "Content-Type": "text/javascript; charset=utf-8" }));
  app.get("/canary.css", c => c.body(CANARY_STYLE, 200, { "Content-Type": "text/css; charset=utf-8" }));
  app.get("/api/complete", c => {
    const views = desk?.current() ?? initial;
    const prefix = c.req.query("q") ?? "";
    const completions = "complete" in resolve
      ? resolve.complete(views.operations, prefix)
      : completeFallback(views.operations, prefix);
    return c.json({ completions });
  });
  for (const path of ["/", "/api/view"]) {
    app.get(path, c => {
      const views = desk?.current() ?? initial;
      const raw = c.req.query("q") ?? "now";
      const result = "resolve" in resolve
        ? resolve.resolve(views.operations, raw)
        : (() => {
            const cmd = resolve(views.routes, raw);
            return cmd
              ? { ok: true as const, command: cmd }
              : { ok: false as const, code: "unknown_command" as const, message: "Unknown command. Try dovre help." };
          })();
      const view = result.ok ? viewFor(views, result.command) : undefined;
      const errorMessage = !result.ok
        ? result.message
        : !view
          ? "Unknown command or record. Try dovre help."
          : undefined;
      const errorCode = !result.ok ? result.code : !view ? "unknown_command" : undefined;
      if (path === "/api/view") {
        return view
          ? c.json(view)
          : c.json({ error: errorMessage, code: errorCode }, 400);
      }
      const actParam = act ? c.req.query("act") : undefined;
      const actFeedback = actParam === "ok" || actParam === "err"
        ? { ok: actParam === "ok", message: (c.req.query("msg") ?? (actParam === "ok" ? "Done." : "Action failed.")).slice(0, 200) }
        : undefined;
      return c.html(
        canaryPage(
          views,
          view ?? views.get("help")!,
          !view || c.req.query("mode") === "terminal",
          !view,
          c.req.query("from"),
          desk && c.req.query("rex"),
          errorMessage,
          normalizeSkin(c.req.query("skin")),
          Boolean(desk?.hub),
          actFeedback,
        ),
        view ? 200 : 400,
      );
    });
  }
  return app;
}
