/**
 * What apps send in to a pack (`ingest` in `contract.ts`): one address and one token a pack. The token
 * stands in for Dovre's cookie, so it's checked before anything else is read, and it only lets an app
 * send. Dovre keeps its hash. The pack gets the body and its type, never the token or other headers.
 */
import { bodyCapped, INGEST_MAX_BYTES, INGEST_PER_MINUTE, rateLimiter } from "../packs/ingest-limits.ts";
import type { IngestAccess, IngestDefinition, PackContext } from "./contract.ts";
import type { KvStore } from "./persistence.ts";

const PREFIX = "dvi_";
const TOKEN_RE = /^Bearer\s+(dvi_[A-Za-z0-9_-]{43})$/i;
/** How often a token's last use is written down. */
const USED_MS = 60_000;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const hashOf = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));

const answer = (status: number, body: BodyInit | null, more: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...more } });

export function createPackIngest(o: { kv: KvStore; now: () => number; log: (line: string) => void }) {
  const limit = rateLimiter(o.now);
  // No pack's id starts with an underscore, so none reaches these through its own `kv`. The last use is
  // apart from the token, so writing it down can't bring back a token that was just replaced.
  const tokenKey = (id: string) => `_ingest:${id}`;
  const usedKey = (id: string) => `_ingest-used:${id}`;
  const noted = new Map<string, number>();

  const kept = async (id: string): Promise<{ hash: string; madeAt: number } | undefined> => {
    const raw = await o.kv.get(tokenKey(id));
    return raw ? JSON.parse(raw) : undefined;
  };

  return {
    access: (id: string, url: string): IngestAccess => ({
      url,
      async token() {
        const it = await kept(id);
        if (!it) return undefined;
        const [hash, at] = (await o.kv.get(usedKey(id)))?.split(" ") ?? [];
        return { madeAt: it.madeAt, ...(hash === it.hash ? { usedAt: Number(at) } : {}) };
      },
      async newToken() {
        const token = PREFIX + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
        await o.kv.put(tokenKey(id), JSON.stringify({ hash: await hashOf(token), madeAt: o.now() }));
        return token;
      },
      revoke: () => o.kv.delete(tokenKey(id)),
    }),

    async receive(id: string, def: IngestDefinition, ctx: PackContext, path: string, request: Request): Promise<Response> {
      try {
        const token = TOKEN_RE.exec(request.headers.get("authorization") ?? "")?.[1];
        const hash = token && (await hashOf(token));
        if (!hash || hash !== (await kept(id))?.hash) return answer(401, "It takes this pack's token, as Authorization: Bearer <token>.", { "www-authenticate": "Bearer" });
        if (!limit(hash, def.perMinute ?? INGEST_PER_MINUTE)) return answer(429, "Too many requests.", { "retry-after": "60" });
        const body = await bodyCapped(request, def.maxBytes ?? INGEST_MAX_BYTES);
        if (!body) return answer(413, "Too large.");
        if (o.now() - (noted.get(hash) ?? -Infinity) >= USED_MS) {
          noted.set(hash, o.now());
          await o.kv.put(usedKey(id), `${hash} ${o.now()}`);
        }
        const res = await def.take(ctx, { path, body, contentType: request.headers.get("content-type") ?? "", contentEncoding: request.headers.get("content-encoding") ?? "" });
        // Some answers can't have a body, and refusing one here would have the app send it all again.
        const bare = res.status === 204 || res.status === 205 || res.status === 304;
        return answer(res.status, bare ? null : ((res.body ?? "") as BodyInit), res.contentType ? { "content-type": res.contentType } : {});
      } catch (err) {
        // The app that sent it isn't who should read why.
        o.log(`Pack ${id}: couldn't take in what was sent: ${err instanceof Error ? err.message : String(err)}`);
        return answer(500, "Not taken in. Dovre's log says why.");
      }
    },
  };
}
