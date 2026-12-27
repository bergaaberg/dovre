/**
 * Server-Sent Events endpoint for the canary workspace (#647).
 * Must be mounted behind the existing `isLocal` + `dovre_canary` cookie middleware.
 */
import type { Hono } from "hono";
import type { Change, Hub } from "../live.ts";

const encoder = new TextEncoder();

/** Under proxies' and Workers' idle limits, so an unchanged page stays connected. */
const KEEPALIVE_MS = 15_000;

export function formatEvent(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function attachCanaryEvents<E extends { Variables: Record<string, unknown> }>(
  app: Hono<E>,
  hub: Hub,
  opts: {
    /**
     * On Cloudflare Workers a response with nothing pending is cancelled as hung, and one request may
     * not write to another's stream. So each stream there looks for a newer change on its own timer.
     */
    pollMs?: number;
  } = {},
): void {
  if (opts.pollMs) {
    attachPolledEvents(app, hub, opts.pollMs);
    return;
  }
  app.get("/api/events", (c) => {
    let cleanup: (() => void) | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          cleanup?.();
          cleanup = undefined;
          try {
            controller.close();
          } catch {}
        };
        const send = (chunk: Uint8Array) => {
          if (closed) return;
          try {
            controller.enqueue(chunk);
          } catch {
            close();
          }
        };
        const unsub = hub.subscribe((change: Change) => {
          send(formatEvent("update", { at: change.at, topics: change.topics }));
        });
        const onAbort = () => close();
        c.req.raw.signal?.addEventListener("abort", onAbort, { once: true });
        cleanup = () => {
          unsub();
          c.req.raw.signal?.removeEventListener("abort", onAbort);
        };
        send(encoder.encode(": connected\n\n"));
        if (c.req.raw.signal?.aborted) close();
      },
      cancel() {
        cleanup?.();
        cleanup = undefined;
      },
    });
    return eventStream(stream);
  });
}

function eventStream(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    },
  });
}

function attachPolledEvents<E extends { Variables: Record<string, unknown> }>(app: Hono<E>, hub: Hub, pollMs: number): void {
  // One subscriber for the app, touching plain data only: it runs inside whichever request published.
  let seq = 0;
  let latest: Change | undefined;
  hub.subscribe((change) => {
    seq++;
    latest = change;
  });
  app.get("/api/events", () => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let seen = seq;
    let quietMs = 0;
    return eventStream(
      new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (chunk: Uint8Array) => {
            quietMs = 0;
            try {
              controller.enqueue(chunk);
            } catch {
              clearInterval(timer);
            }
          };
          send(encoder.encode(": connected\n\n"));
          timer = setInterval(() => {
            quietMs += pollMs;
            if (seen !== seq && latest) {
              seen = seq;
              send(formatEvent("update", { at: latest.at, topics: latest.topics }));
            } else if (quietMs >= KEEPALIVE_MS) {
              send(encoder.encode(": keepalive\n\n"));
            }
          }, pollMs);
        },
        cancel() {
          clearInterval(timer);
        },
      }),
    );
  });
}
