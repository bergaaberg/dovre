/**
 * Server-Sent Events endpoint for the canary workspace (#647).
 * Must be mounted behind the existing `isLocal` + `dovre_canary` cookie middleware.
 */
import type { Hono } from "hono";
import type { Change, Hub } from "../live.ts";

const encoder = new TextEncoder();

export function formatEvent(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function attachCanaryEvents<E extends { Variables: Record<string, unknown> }>(
  app: Hono<E>,
  hub: Hub,
): void {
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
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      },
    });
  });
}
