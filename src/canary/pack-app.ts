/**
 * A page a pack draws itself (`app` in `contract.ts`): its script and styles as files of their own under
 * `/apps/<id>/`, and what the script asks for at `POST /call/<id>/<name>`, behind Dovre's cookie and
 * origin check. An answer is lines of JSON, so one that takes a while shows as it comes. Nothing that's
 * asked or answered is kept or logged here. The browser's part is `appsScript`.
 */
import type { AnyPack, AppDefinition, PackContext } from "./contract.ts";

/** The largest question a page may ask. */
export const CALL_MAX_BYTES = 4 * 1024 * 1024;

/** Where a page finds the script and the styles. */
export type AppShown = { script: string; styles?: string };
export type AppFile = { body: string; type: string };
/** How a call that writes went, for the list of what Dovre did. */
export type CallDone = (ok: boolean, error?: string) => Promise<void>;

/** Why a pack's `app` can't be used, for the log. */
export function appProblem(def: AnyPack, nameOk: (name: string) => boolean): string | undefined {
  const a = def.app;
  if (!a) return undefined;
  if (typeof a.script !== "string" || !a.script.trim()) return "its app has no script.";
  if (a.styles !== undefined && typeof a.styles !== "string") return "its app has styles that aren't text.";
  for (const [name, call] of Object.entries(a.calls ?? {})) {
    if (!nameOk(name)) return `"${name}" can't name a call.`;
    if (typeof call?.run !== "function") return `the call "${name}" has no run.`;
  }
  return undefined;
}

/** The files it's served as. The name changes with what's in them, so a page never runs an old one. */
export async function appFiles(id: string, app: AppDefinition): Promise<{ shown: AppShown; files: ReadonlyMap<string, AppFile> }> {
  const files = new Map<string, AppFile>();
  const add = async (body: string, ending: string, type: string) => {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)));
    const name = `${[...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")}.${ending}`;
    files.set(name, { body, type: `${type}; charset=utf-8` });
    return `/apps/${id}/${name}`;
  };
  const script = await add(app.script, "js", "text/javascript");
  // Its styles hold inside its own part of the page, and nowhere else.
  const styles = app.styles?.trim() ? await add(`@scope (.cx-app[data-app="${id}"]) {\n${app.styles}\n}\n`, "css", "text/css") : undefined;
  return { shown: { script, ...(styles ? { styles } : {}) }, files };
}

async function questionOf(request: Request): Promise<{ input: unknown } | { status: 400 | 413 | 415 }> {
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get("content-type") ?? "")) return { status: 415 };
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const part of (request.body ?? new Blob([]).stream()) as unknown as AsyncIterable<Uint8Array>) {
      size += part.byteLength;
      if (size > CALL_MAX_BYTES) return { status: 413 };
      parts.push(part);
    }
    return { input: JSON.parse(await new Blob(parts as BlobPart[]).text()) };
  } catch {
    return { status: 400 };
  }
}

const isMany = (v: unknown): v is AsyncIterable<unknown> => typeof (v as { [Symbol.asyncIterator]?: unknown } | null | undefined)?.[Symbol.asyncIterator] === "function";

/**
 * Asks the pack, and passes on each value as it comes: `{"value":…}` a line, then `{"done":true}` or
 * `{"error":…}`. A page that goes away or gives up stops it. `log` gets what the pack throws.
 */
export async function answerCall(app: AppDefinition, ctx: PackContext, name: string, request: Request, log: (why: string) => void, done?: CallDone): Promise<Response | undefined> {
  const call = app.calls && Object.hasOwn(app.calls, name) ? app.calls[name] : undefined;
  if (!call) return undefined;
  const asked = await questionOf(request);
  if ("status" in asked) return new Response(null, { status: asked.status });

  const stop = new AbortController();
  const line = (v: object) => new TextEncoder().encode(`${JSON.stringify(v)}\n`);
  let values: AsyncIterator<unknown> | undefined;
  let ended = false;
  const end = async (ok: boolean, error?: string) => {
    if (ended) return;
    ended = true;
    if (call.writes) await done?.(ok, error).catch((err: unknown) => log(`the call "${name}" couldn't be logged: ${String(err)}`));
  };
  async function* one() {
    const answer = await call!.run(ctx, asked && "input" in asked ? asked.input : undefined, { signal: stop.signal });
    if (isMany(answer)) yield* answer;
    else yield answer;
  }
  const giveUp = async () => {
    stop.abort();
    // It may be in the middle of something, so nobody waits for it to have stopped.
    void values?.return?.()?.then(undefined, () => {});
    await end(false, "It was stopped before it was done.");
  };
  request.signal.addEventListener("abort", () => void giveUp(), { once: true });

  const body = new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        values ??= one();
        const next = await values.next();
        if (stop.signal.aborted) return;
        if (!next.done) return out.enqueue(line({ value: next.value }));
        await end(true);
        out.enqueue(line({ done: true }));
      } catch (err) {
        if (stop.signal.aborted) return;
        log(`the call "${name}" failed: ${err instanceof Error && err.message ? err.message : String(err)}`);
        await end(false, "It failed.");
        out.enqueue(line({ error: "Something went wrong. Dovre's log says why." }));
      }
      out.close();
    },
    cancel: giveUp,
  }, { highWaterMark: 0 });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

/** Starts the pack's script on its page, and stops it when the person leaves. */
export const appsScript = String.raw`
const packApps = new Map();
async function callPack(id, name, input, { signal, onValue } = {}) {
  const res = await fetch("/call/" + id + "/" + name, {
    method: "POST", redirect: "error", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(input ?? null),
  });
  if (!res.ok) throw new Error(res.status === 413 ? "That's too much to send at once." : "Dovre didn't take it. Reload the page and try again.");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "", last;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("The answer stopped halfway.");
    const lines = (rest + value).split("\n");
    rest = lines.pop();
    for (const line of lines) {
      const said = JSON.parse(line);
      if (said.error) throw new Error(said.error);
      if (said.done) return last;
      last = said.value;
      onValue?.(last);
    }
  }
}
function syncPackApps() {
  for (const [el, stop] of packApps) {
    if (!el.isConnected) { stop.abort(); packApps.delete(el); }
  }
  document.querySelectorAll(".cx-app").forEach(async el => {
    if (packApps.has(el)) return;
    const stop = new AbortController();
    packApps.set(el, stop);
    const { app: id, script } = el.dataset;
    const root = el.querySelector("[data-app-root]");
    // What it asks ends with the page, whatever else would have ended it.
    const call = (name, input, opts = {}) => callPack(id, name, input, { ...opts, signal: opts.signal ? AbortSignal.any([opts.signal, stop.signal]) : stop.signal });
    try {
      const { default: mount } = await import(script);
      if (!stop.signal.aborted) await mount({ root, call, signal: stop.signal });
    } catch (err) {
      if (stop.signal.aborted) return;
      console.error(err);
      root.textContent = "This page couldn't be drawn. The browser's console says why.";
    }
  });
}
syncPackApps();
`;
