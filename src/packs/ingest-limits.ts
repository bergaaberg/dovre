/** The limits on what apps may send in, for 1.x packs (`ingest.ts`) and 2.0's (`src/canary/pack-ingest.ts`). */

/** Default body cap, when the pack names none. */
export const INGEST_MAX_BYTES = 4 * 1024 * 1024;
/** Requests per token per minute, when the pack names none. Per process (hosted: per isolate). */
export const INGEST_PER_MINUTE = 600;

/** A fixed-window counter per token: true while under the limit. */
export function rateLimiter(now: () => number = Date.now) {
  const seen = new Map<string, { start: number; n: number }>();
  return (key: string, perMinute: number): boolean => {
    const t = now();
    const w = seen.get(key);
    if (!w || t - w.start >= 60_000) {
      if (seen.size > 10_000) seen.clear();
      seen.set(key, { start: t, n: 1 });
      return true;
    }
    w.n++;
    return w.n <= perMinute;
  };
}

/** Reads the body up to `max` bytes; undefined when it's bigger. */
export async function bodyCapped(req: Request, max: number): Promise<Uint8Array | undefined> {
  const said = Number(req.headers.get("content-length") ?? NaN);
  if (Number.isFinite(said) && said > max) return undefined;
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.byteLength));
  return out;
}
