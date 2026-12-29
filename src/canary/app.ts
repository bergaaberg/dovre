import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { actingAs } from "../actor.ts";
import { html } from "../html.ts";
import { strictOrigin } from "../strict.ts";
import { viewingAs } from "../viewer.ts";
import type { WorkspaceHost } from "./host.ts";
import type { RexDesk } from "./rex.ts";
import { setCookie } from "hono/cookie";
import { CANARY_STYLE } from "../ui/style.ts";
import { logAction } from "../actions/deploys.ts";
import { dispatchAction, type ActionConfig } from "./actions.ts";
import { localTokenAuth, type AuthAdapter, type AuthMode } from "./auth.ts";
import { attachLiveEvents } from "./live-events.ts";
import { searchWorkspace } from "./mcp/search.ts";
import { navigation } from "./navigation.ts";
import { completeFallback } from "./operations.ts";
import { openView } from "./pack.ts";
import { catalog } from "./model.ts";
import { plainPage } from "./plain-page.ts";
import type { ShellPrefs } from "./prefs.ts";
import { composePlugins, type Plugin } from "./plugin.ts";
import { attachPush, isPushPost, type PushConfig } from "./push.ts";
import type { CommandEngine } from "./resolve.ts";
import { createSurfaceRegistry, type SurfaceRegistry } from "./surface-registry.ts";
import { renderWorkspacePage, normalizeSkin, type CheckoutSwitcher } from "./view.ts";

type ResolverFn = CommandEngine | ((routes: string[], input: string) => string | undefined);

export type AppVariables = {
  clicks: Map<string, string>;
  viewer: string;
  authMode: AuthMode;
  publicOrigin?: string;
};

/** Canary HTTP app supporting local token auth (default) or hosted Access/OIDC auth. */
export function createWorkspaceApp(
  resolve: ResolverFn,
  authOrToken: string | AuthAdapter,
  initial = catalog(),
  desk?: RexDesk,
  act?: ActionConfig,
  host?: WorkspaceHost,
  prefs?: ShellPrefs,
  surfaces?: SurfaceRegistry,
  plugins?: readonly Plugin[],
  push?: PushConfig,
) {
  const mergedSurfaces = (() => {
    if (!surfaces && !plugins?.length) return undefined;
    const reg = createSurfaceRegistry();
    if (plugins?.length) {
      const fromPlugins = composePlugins(plugins).surfaces;
      for (const m of fromPlugins.mounts()) reg.register(m, (b, e) => fromPlugins.render(b, e));
    }
    if (surfaces) {
      for (const m of surfaces.mounts()) reg.register(m, (b, e) => surfaces.render(b, e));
    }
    return reg;
  })();
  const auth = typeof authOrToken === "string" ? localTokenAuth(authOrToken) : authOrToken;
  const currentViews = (viewer?: string) =>
    host?.forViewer ? host.forViewer(viewer) : (host?.current() ?? desk?.current() ?? initial);
  const liveHub = host?.hub ?? desk?.hub;
  const hasSwitcher = Boolean(host && host.checkouts().length > 1);
  const switcherOf = (): CheckoutSwitcher | undefined => {
    if (!host || host.checkouts().length <= 1) return undefined;
    return {
      active: host.activeCheckout()?.repo ?? host.scope().activeRepo ?? "",
      options: host.checkouts().map((c) => ({ repo: c.repo, label: c.label ?? c.repo })),
    };
  };
  const app = new Hono<{ Variables: AppVariables }>();
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const isRexPost = desk && c.req.method === "POST" && c.req.path === "/rex";
    const isActPost = act && c.req.method === "POST" && c.req.path === "/act";
    const isCheckoutPost = hasSwitcher && c.req.method === "POST" && c.req.path === "/checkout";
    const isFormatPost = c.req.method === "POST" && c.req.path === "/api/format";
    const isFilesPost = act?.files && c.req.method === "POST" && c.req.path.startsWith("/files/");
    const isCallPost = act?.apps && c.req.method === "POST" && c.req.path.startsWith("/call/");
    const action = isCallPost || isRexPost || isActPost || isFilesPost || isCheckoutPost || isFormatPost || (push && c.req.method === "POST" && isPushPost(c.req.path));
    if (!action && !["GET", "HEAD"].includes(c.req.method)) return c.notFound();
    const res = await auth.authenticate(c.req.raw, new URL(c.req.url));
    if (res.kind === "login") {
      setCookie(c, res.cookie.name, res.cookie.value, {
        httpOnly: true,
        sameSite: "Strict",
        path: "/",
        ...(res.cookie.secure ? { secure: true } : {}),
      });
      return c.redirect(res.redirect, 303);
    }
    if (res.kind === "deny") return c.notFound();
    c.set("viewer", res.viewer);
    c.set("authMode", res.mode);
    if (res.publicOrigin) c.set("publicOrigin", res.publicOrigin);
    return viewingAs(res.mode === "hosted" ? res.viewer : undefined, () => next());
  });
  if (desk || act || hasSwitcher) {
    app.use("*", contextStorage(), async (c, next) => {
      // no-referrer makes Chromium send Origin: null for form posts. Keep login URLs private.
      if (c.req.path === "/") c.header("Referrer-Policy", "same-origin");
      // One press, unless a pack asks first because what it does can't be undone or reaches somebody.
      const clicks = new Map<string, string>();
      for (const [k, v] of currentViews(c.get("viewer")).defaultClicks ?? []) clicks.set(k, v);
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
  if (hasSwitcher && host) {
    app.post("/checkout", strictOrigin, async c => {
      if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded")) return c.notFound();
      const data = new URLSearchParams(await c.req.text());
      const selectedRepo = data.get("repo") ?? "";
      const switched = await host.selectCheckout(selectedRepo);
      if (switched && prefs) await prefs.set(c.get("viewer"), { activeRepo: selectedRepo });
      const rawQ = (data.get("q") ?? "now").trim();
      const safeQ = rawQ && rawQ.length <= 250 && !/[\r\n]/.test(rawQ) ? rawQ : "now";
      const query = new URLSearchParams({
        q: safeQ,
        mode: data.get("mode") === "terminal" ? "terminal" : "workspace",
      });
      const skin = normalizeSkin(data.get("skin") ?? undefined);
      if (skin !== "editorial") query.set("skin", skin);
      return c.redirect("/?" + query, 303);
    });
  }
  if (act) {
    app.post("/act", strictOrigin, async c => {
      if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded")) return c.notFound();
      const viewer = c.get("viewer");
      const views = currentViews(viewer);
      const data = new URLSearchParams(await c.req.text());
      const run = () => dispatchAction(views, data, act.handle, { db: act.db, viewer });
      const result = c.get("authMode") === "hosted" ? await actingAs({ email: viewer }, run) : await run();
      // A page of Dovre's own that moves on: `form-action` stops a redirect from a form to another site.
      if (result.ok && result.goTo) {
        return c.html(plainPage({ title: "On to the sign-in", text: result.message, link: { href: result.goTo, label: `Go to ${new URL(result.goTo).host}`, away: true }, then: true }));
      }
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
  if (act?.files) {
    const take = act.files;
    app.post("/files/:id", strictOrigin, async c => {
      const id = c.req.param("id");
      const res = await take(id, c.req.query("name") ?? "", c.req.raw);
      if (!res) return c.notFound();
      // What the file is called can say too much for a log that's kept.
      if (act.db) await logAction(act.db, { kind: `${id}.files`, target: `packs ${id}`, ok: res.ok, ...(res.ok ? {} : { error: "The file wasn't taken in." }) });
      const to = "/?" + new URLSearchParams({ q: (res.ok && res.next) || `packs ${id}`, act: res.ok ? "ok" : "err", msg: res.message.slice(0, 200) });
      return c.json({ ok: res.ok, message: res.message.slice(0, 200), to });
    });
  }
  if (act?.apps) {
    const apps = act.apps;
    app.get("/apps/:id/:file", (c) => {
      const file = apps.file(c.req.param("id"), c.req.param("file"));
      return file ? c.body(file.body, 200, { "Content-Type": file.type }) : c.notFound();
    });
    app.post("/call/:id/:name", strictOrigin, async (c) => {
      const { id, name } = c.req.param();
      const res = await apps.call(id, name, c.req.raw, async (ok, error) => {
        if (act.db) await logAction(act.db, { kind: `${id}.${name}`, target: `packs ${id}`, ok, ...(error ? { error } : {}) });
      });
      return res ?? c.notFound();
    });
  }
  if (push) attachPush(app, push);
  if (liveHub) attachLiveEvents(app, liveHub, auth.mode === "hosted" ? { pollMs: 2_000 } : {});
  app.get("/canary.js", c => c.body(navigation, 200, { "Content-Type": "text/javascript; charset=utf-8" }));
  app.get("/canary.css", c => c.body(CANARY_STYLE, 200, { "Content-Type": "text/css; charset=utf-8" }));
  app.get("/api/complete", c => {
    const views = currentViews(c.get("viewer"));
    const prefix = c.req.query("q") ?? "";
    const completions = "complete" in resolve
      ? resolve.complete(views.operations, prefix)
      : completeFallback(views.operations, prefix);
    return c.json({ completions });
  });
  app.get("/api/search", c => {
    const views = currentViews(c.get("viewer"));
    const rawQuery = c.req.query("q") ?? "";
    if (rawQuery.length > 256) {
      return c.json({ error: "Query is too long (max 256 bytes).", code: "too_long" }, 400);
    }
    const rawLimit = Number(c.req.query("limit") ?? 20);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 20;
    const hits = searchWorkspace(
      views,
      rawQuery,
      limit,
      "search" in resolve ? resolve : undefined,
    );
    return c.json({ query: rawQuery, hits });
  });
  app.get("/api/assist", async c => {
    const viewer = c.get("viewer");
    const views = currentViews(viewer);
    const packId = c.req.query("pack") ?? "";
    const action = c.req.query("action") ?? "";
    const text = c.req.query("text") ?? "";
    if (text.length > 4096 || new TextEncoder().encode(text).length > 4096) {
      return c.json({ error: "Text is too long (max 4096 bytes).", code: "too_long" }, 400);
    }
    const handler = packId && action ? views.packAssists?.get(packId) : undefined;
    if (!handler) {
      return c.json({ error: "Assist handler not found.", code: "not_found" }, 404);
    }
    const rawCursor = Number(c.req.query("cursor") ?? text.length);
    const cursor = Number.isFinite(rawCursor)
      ? Math.min(text.length, Math.max(0, Math.floor(rawCursor)))
      : text.length;
    const result = await handler({ action, text, cursor, viewer });
    if (!result) {
      return c.json({ error: "Assist handler not found.", code: "not_found" }, 404);
    }
    return c.json(result);
  });
  app.post("/api/format", strictOrigin, async c => {
    const ct = c.req.header("content-type") ?? "";
    if (!ct.toLowerCase().startsWith("application/json")) {
      return c.json({ ok: false, code: "invalid_content_type", message: "Expected application/json." }, 400);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ ok: false, code: "invalid_json", message: "Malformed JSON request body." }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ ok: false, code: "invalid_body", message: "Expected JSON object." }, 400);
    }
    const { pack, action, text, mode } = body as Record<string, unknown>;
    if (typeof pack !== "string" || typeof action !== "string" || typeof text !== "string" || (mode !== undefined && typeof mode !== "string")) {
      return c.json({ ok: false, code: "invalid_body", message: "Expected string pack, action, and text." }, 400);
    }
    if (text.length > 20_000 || new TextEncoder().encode(text).length > 20_000) {
      return c.json({ ok: false, code: "too_long", message: "Text is too long (max 20000 bytes)." }, 400);
    }
    const viewer = c.get("viewer");
    const handler = pack && action ? currentViews(viewer).packFormats?.get(pack) : undefined;
    if (!handler) {
      return c.json({ ok: false, code: "not_found", message: "Format handler not found." }, 404);
    }
    const res = await handler({ action, text, ...(mode !== undefined ? { mode } : {}), viewer });
    if (!res) {
      return c.json({ ok: false, code: "not_found", message: "Format handler not found." }, 404);
    }
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, message: res.message }, 400);
    }
    return c.json({ ok: true, text: res.text, changed: res.text !== text });
  });
  for (const path of ["/", "/api/view"]) {
    app.get(path, async c => {
      const viewer = c.get("viewer");
      const views = currentViews(viewer);
      const raw = c.req.query("q") ?? "now";
      const result = "resolve" in resolve
        ? resolve.resolve(views.operations, raw)
        : (() => {
            const cmd = resolve(views.routes, raw);
            return cmd
              ? { ok: true as const, command: cmd }
              : { ok: false as const, code: "unknown_command" as const, message: "Unknown command. Try dovre help." };
          })();
      const view = result.ok ? (await openView(views, result.command)).view : undefined;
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
      const rawSkin = c.req.query("skin");
      const skin = rawSkin === "editorial" || rawSkin === "workbench"
        ? (prefs ? (await prefs.set(viewer, { skin: rawSkin })).skin! : rawSkin)
        : (prefs ? (await prefs.get(viewer)).skin ?? "editorial" : normalizeSkin(rawSkin));
      return c.html(
        renderWorkspacePage(
          views,
          view ?? views.get("help")!,
          !view || c.req.query("mode") === "terminal",
          !view,
          c.req.query("from"),
          desk && c.req.query("rex"),
          errorMessage,
          skin,
          Boolean(liveHub),
          actFeedback,
          switcherOf(),
          "resolve" in resolve ? resolve : undefined,
          mergedSurfaces,
          Boolean(push),
          Boolean(prefs),
        ),
        view ? 200 : 400,
      );
    });
  }
  app.onError((err, c) => {
    console.error("Request failed:", err);
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: "Internal workspace error.", code: "internal_error" }, 500);
    }
    return c.html(
      html`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Error · Dovre canary</title><link rel="stylesheet" href="/canary.css"></head><body class="cx"><main><section class="cx-section"><h1>Something went wrong</h1><p>The workspace hit an unexpected error. Try again or return to Now.</p><p><a href="/?q=now">Back to Now</a></p></section></main></body></html>`,
      500,
    );
  });
  return app;
}

/** @deprecated Use `createWorkspaceApp`. */
export const createCanary = createWorkspaceApp;
