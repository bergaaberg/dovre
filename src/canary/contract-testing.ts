/** Runs packs written to `contract.ts` in the real app, on a database in memory: for a pack's own tests. */
import { openDb } from "../db.ts";
import { createWorkspaceApp } from "./app.ts";
import type { AnyPack } from "./contract.ts";
import { createWorkspaceHost } from "./host.ts";
import { createPackRuntime } from "./pack-runtime.ts";
import type { HostServices } from "./services.ts";

export type TestPacksOptions = {
  now?: () => number;
  env?: Record<string, string>;
  /** A Dovre without a database. */
  noDb?: boolean;
  services?: Partial<HostServices>;
};

const ORIGIN = "http://127.0.0.1:4849";

export async function startPacks(packs: readonly AnyPack[], opts: TestPacksOptions = {}) {
  const now = opts.now ?? Date.now;
  const lines: string[] = [];
  const db = openDb({ path: ":memory:" }).DB;
  const runtime = await createPackRuntime({
    packs, runtime: "local", env: opts.env, services: opts.services, now, log: (line) => lines.push(line),
    callbackBase: `${ORIGIN}/callback`,
    ingestBase: `${ORIGIN}/ingest`,
    takesFiles: true,
    runsApps: true,
    ...(opts.noDb ? {} : { db }),
  });
  const host = await createWorkspaceHost({ repos: ["o/a"], owners: "o", now, packs: runtime });
  const app = createWorkspaceApp((_routes, q) => q, "secret", host.current(), undefined, { db, handle: runtime.handler(host.refresh), files: (id, name, request) => runtime.file(id, name, request, host.refresh), apps: { file: runtime.appFile, call: (id, name, request, done) => runtime.call(id, name, request, host.refresh, done) } }, host);
  const headers = { host: "127.0.0.1:4849", cookie: "dovre_canary=secret" };
  return {
    host,
    db,
    /** What was logged. */
    lines,
    get: (command: string) => app.request(`${ORIGIN}/?q=${encodeURIComponent(command)}`, { headers }),
    /** A sign-in that comes back from another site. */
    callback: (id: string, params: Record<string, string>) => runtime.callback(id, params, host.refresh),
    /** What an app posts to a pack's address, `path` being what comes after it. Undefined where nothing takes it. */
    ingest: (id: string, path: string, init: { token?: string; body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> } = {}) =>
      runtime.ingest(id, path, new Request(`${ORIGIN}/ingest/${id}/${path}`, { method: "POST", body: init.body ?? "", headers: { ...init.headers, ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) } })),
    /** Drops a file on a pack's page. `to` is where the page goes then. Undefined where nothing takes it. */
    async drop(id: string, name: string, body: string | Uint8Array<ArrayBuffer>): Promise<{ ok: boolean; message: string; to: URLSearchParams } | undefined> {
      const res = await app.request(`${ORIGIN}/files/${id}?name=${encodeURIComponent(name)}`, { method: "POST", headers: { ...headers, origin: ORIGIN }, body });
      if (!res.ok) return undefined;
      const said = await res.json() as { ok: boolean; message: string; to: string };
      return { ...said, to: new URL(said.to, ORIGIN).searchParams };
    },
    /** What a page the pack draws itself gets when it calls: every value, and the error if it ended in one. Undefined where nothing answers. `signal` is the page being left. */
    async call(id: string, name: string, input: unknown, { signal }: { signal?: AbortSignal } = {}): Promise<{ values: unknown[]; error?: string } | undefined> {
      const res = await app.request(`${ORIGIN}/call/${id}/${name}`, { method: "POST", headers: { ...headers, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(input ?? null), signal });
      if (!res.ok) return undefined;
      const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as { value?: unknown; done?: true; error?: string });
      const { error } = lines.pop()!;
      return { values: lines.map((l) => l.value), ...(error ? { error } : {}) };
    },
    /** Posts a confirmed action, and answers with what the page would say: `act` is `ok` or `err`. `goTo` is where it sends the browser. */
    async act(form: Record<string, string>): Promise<URLSearchParams> {
      const res = await app.request(`${ORIGIN}/act`, {
        method: "POST",
        headers: { ...headers, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form),
      });
      const away = /<a data-leave href="([^"]*)"/.exec(res.headers.has("location") ? "" : await res.text())?.[1];
      if (away) return new URLSearchParams({ act: "ok", goTo: away.replaceAll("&amp;", "&") });
      return new URL(res.headers.get("location") ?? "/", ORIGIN).searchParams;
    },
  };
}
