/**
 * Who gets in (PLAN D16). Two modes, and a request never picks its own:
 * - Local (the default): a localhost Host and the launch-token cookie. Anything else is a 404.
 *   PUBLIC_ORIGIN (opt-in, #74) adds exactly one more Host: the address an authenticating proxy
 *   serves this Dovre at. The cookie is still required.
 * - Hosted (IS_HOSTED=1, set by the Worker, never by a request): the Cf-Access-Jwt-Assertion
 *   header, its RS256 signature checked against the issuer's published keys, with its issuer,
 *   audience and expiry. The issuer is Cloudflare Access (CF_ACCESS_TEAM, CF_ACCESS_AUD) or any
 *   other that publishes a JWKS (AUTH_ISSUER, AUTH_AUD, AUTH_JWKS_URL). Without one configured,
 *   nobody gets in.
 */
import { timingSafeEqual } from "node:crypto";
import { MACHINE_ID } from "./bridge/wire.ts";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
export const COOKIE = "u_tk";

type CfAccessPayload = {
  aud?: string | string[];
  email?: string;
  exp?: number;
  nbf?: number;
  iss?: string;
  sub?: string;
  type?: string;
  /** A paired machine's id (H6), in a token an issuer signed for the bridge. */
  service?: unknown;
  /** Who paired that machine (Team T4: their email); its agents are theirs alone to see. */
  owner?: unknown;
  /** A service token's client id (Access puts it here instead of an email). */
  common_name?: string;
};

export function sameSecret(presented: string | undefined, expected: string | undefined): boolean {
  if (!presented || !expected) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieOf(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(/;\s*/)) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at) === name) return decodeURIComponent(part.slice(at + 1));
  }
  return undefined;
}

/**
 * PUBLIC_ORIGIN, checked: exactly `https://host[:port]` (or http), nothing else. Unset: undefined.
 * Anything looser (a path, a wildcard, a login in the URL, a default port spelled out) throws, so a
 * typo stops the start rather than letting in more than was meant.
 */
export function publicOriginOf(value: string | undefined): string | undefined {
  const s = value?.trim();
  if (!s) return undefined;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`PUBLIC_ORIGIN isn't a URL: write it as https://dovre.example.com`);
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || !/^(\[[0-9a-f:.]+\]|[a-z0-9-]+(\.[a-z0-9-]+)*)$/.test(u.hostname) || u.origin.toLowerCase() !== s.replace(/\/$/, "").toLowerCase())
    throw new Error(`PUBLIC_ORIGIN must be exactly scheme://host[:port], with no path: write it as https://dovre.example.com`);
  return u.origin;
}

/** A localhost Host, or exactly PUBLIC_ORIGIN's host (and port) when it's set. */
export function isLocal(request: Request, publicOrigin?: string): boolean {
  try {
    const u = new URL(request.url);
    return LOCAL_HOSTS.includes(u.hostname) || (!!publicOrigin && u.host === new URL(publicOrigin).host);
  } catch {
    return false;
  }
}

/** Local mode: a localhost (or PUBLIC_ORIGIN) Host, no DNS rebinding, and the launch-token cookie. */
export function allowed(request: Request, token: string | undefined, publicOrigin?: string): boolean {
  return isLocal(request, publicOrigin) && sameSecret(cookieOf(request, COOKIE), token);
}

/** Whether a write's Origin is this app's own: the request's own origin, or exactly PUBLIC_ORIGIN. */
export function isOwnOrigin(request: Request, origin: string | null | undefined, publicOrigin?: string): boolean {
  if (!origin) return false;
  try {
    return origin === new URL(request.url).origin || (!!publicOrigin && origin === publicOrigin);
  } catch {
    return false;
  }
}

/** The login cookie is Secure when it was asked for at an https PUBLIC_ORIGIN's own host. */
export function secureCookie(request: Request, publicOrigin?: string): boolean {
  if (!publicOrigin?.startsWith("https:")) return false;
  try {
    return new URL(request.url).host === new URL(publicOrigin).host;
  } catch {
    return false;
  }
}

// ── Hosted: Cloudflare Access, or any RS256 issuer ──

const b64urlBytes = (s: string): Uint8Array<ArrayBuffer> => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const b64urlJson = (s: string): unknown => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

type AccessConfig = {
  /** Cloudflare Access: the team, "myteam" or "myteam.cloudflareaccess.com". */
  team?: string;
  /** Any other issuer: its exact `iss` (https), and where its keys are (default `<issuer>/.well-known/jwks.json`). Wins over `team`. */
  issuer?: string;
  jwksUrl?: string;
  /** The expected audience: the Access application's AUD tag, or the issuer's `aud` for this instance. */
  aud: string;
  /** Lowercased; unset or empty: whoever the Access policy lets through. */
  allowedEmails?: string[];
  /**
   * The one workers.dev host an Access app covers (WORKERS_DEV_HOST, #98: an instance with no domain
   * of its own). Any other workers.dev host is refused: there, Access set on a custom domain isn't.
   */
  workersDevHost?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  /** Tests: how long a request waits on the keys' fetch (default FETCH_MS). */
  waitMs?: number;
};

type AccessEnv = { CF_ACCESS_TEAM?: string; CF_ACCESS_AUD?: string; AUTH_ISSUER?: string; AUTH_AUD?: string; AUTH_JWKS_URL?: string; ALLOWED_EMAILS?: string; WORKERS_DEV_HOST?: string };

const httpsUrl = (v: string): boolean => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password && !u.hash;
  } catch {
    return false;
  }
};

/**
 * Hosted mode's config from the environment, or undefined when it's incomplete (then nobody gets in).
 * AUTH_ISSUER, when set, wins: a bad or half-set one shuts the door rather than falling back to Access.
 */
export function accessConfigOf(env: AccessEnv): AccessConfig | undefined {
  const allowedEmails = (env.ALLOWED_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const wd = env.WORKERS_DEV_HOST?.trim().toLowerCase();
  const workersDevHost = wd && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(wd) ? wd : undefined;
  const issuer = env.AUTH_ISSUER?.trim();
  if (issuer) {
    const aud = env.AUTH_AUD?.trim();
    const jwksUrl = env.AUTH_JWKS_URL?.trim() || `${issuer.replace(/\/+$/, "")}/.well-known/jwks.json`;
    if (!aud || !httpsUrl(issuer) || !httpsUrl(jwksUrl)) return undefined;
    return { issuer, jwksUrl, aud, allowedEmails, ...(workersDevHost && { workersDevHost }) };
  }
  const team = env.CF_ACCESS_TEAM?.trim();
  const aud = env.CF_ACCESS_AUD?.trim();
  if (!team || !aud) return undefined;
  return { team, aud, allowedEmails, ...(workersDevHost && { workersDevHost }) };
}

/** Where the keys are and the `iss` a token must carry. */
function endpointsOf(cfg: AccessConfig): { issuer: string; certs: string } | undefined {
  if (cfg.issuer) return { issuer: cfg.issuer, certs: cfg.jwksUrl ?? `${cfg.issuer.replace(/\/+$/, "")}/.well-known/jwks.json` };
  if (!cfg.team) return undefined;
  const host = cfg.team.includes(".") ? cfg.team : `${cfg.team}.cloudflareaccess.com`;
  return { issuer: `https://${host}`, certs: `https://${host}/cdn-cgi/access/certs` };
}

/**
 * A person (their email), or a service: never both. Pages take only a person; /bridge only a service.
 * A service is an Access service token (its client id), or a machine an issuer names in its
 * `service` claim (H6: a paired bridge), which says `machine`, and `owner` when the issuer names
 * who paired it (T4).
 */
export type Verified = { email: string; service?: undefined; machine?: undefined; owner?: undefined } | { service: string; email?: undefined; machine?: boolean; owner?: string };

/** An email as a claim may name one: lowercased, or undefined. */
const emailOf = (v: unknown): string | undefined => (typeof v === "string" && v.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(v) ? v.toLowerCase() : undefined);
/** Checks a hosted request: who it is, or undefined (refused). */
export type AccessVerifier = (request: Request) => Promise<Verified | undefined>;

type Jwk = JsonWebKey & { kid?: string };
const KEYS_FOR_MS = 60 * 60 * 1000;
/** A token naming a key we don't have refetches the keys, at most this often (issuers rotate them). */
const REFETCH_AFTER_MS = 60 * 1000;
/** The longest a request waits on the keys' fetch; one older is dropped and started again. */
const FETCH_MS = 5000;

export function createAccessVerifier(cfg: AccessConfig): AccessVerifier {
  const fetchFn = cfg.fetchFn ?? fetch;
  const waitMs = cfg.waitMs ?? FETCH_MS;
  const now = cfg.now ?? Date.now;
  const ends = endpointsOf(cfg);
  if (!ends) return async () => undefined;
  const { issuer, certs } = ends;
  const emails = cfg.allowedEmails?.length ? new Set(cfg.allowedEmails) : undefined;
  let keys = new Map<string, CryptoKey>();
  let keysAt = 0;
  // The keys' fetch is shared by the requests that wait on it. On a Worker, one started by a request
  // that was then cancelled never settles (nor does its abort timer), so each caller waits on its own
  // timer, and a fetch older than that is dropped and started again: a stuck one can't hold every page.
  let inflight: { p: Promise<void>; at: number } | undefined;

  const fetchKeys = (): Promise<void> => {
    if (inflight && now() - inflight.at < waitMs) return inflight.p;
    const mine: { p: Promise<void>; at: number } = { at: now(), p: Promise.resolve() };
    mine.p = (async () => {
      try {
        const res = await fetchFn(certs, { signal: AbortSignal.timeout(waitMs) });
        if (!res.ok) return;
        const body = (await res.json()) as { keys?: Jwk[] };
        const next = new Map<string, CryptoKey>();
        for (const k of body.keys ?? []) {
          if (k.kty !== "RSA" || !k.kid) continue;
          next.set(k.kid, await crypto.subtle.importKey("jwk", k, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
        }
        if (next.size) {
          keys = next;
          keysAt = now();
        }
      } catch {
        // Unreachable or odd: keep what we had; a request without a known key is refused.
      } finally {
        if (inflight === mine) inflight = undefined;
      }
    })();
    inflight = mine;
    return mine.p;
  };

  /** Waits on the keys' fetch at most `waitMs`, with the timer in this request. */
  const load = async (): Promise<void> => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const shared = fetchKeys();
    // It never fails by itself, so this is Cloudflare saying that its request has ended.
    const got = shared.catch(() => {
      if (inflight?.p === shared) inflight = undefined;
      return fetchKeys().catch(() => {});
    });
    await Promise.race([got, new Promise<void>((res) => (t = setTimeout(res, waitMs)))]).finally(() => clearTimeout(t));
  };

  const keyFor = async (kid: string): Promise<CryptoKey | undefined> => {
    const age = now() - keysAt;
    if (keys.has(kid) && age > KEYS_FOR_MS) {
      // Old but known: answer with it and refresh behind (Access keeps an old key valid a while after rotating).
      void load();
    } else if (!keysAt || (!keys.has(kid) && age > REFETCH_AFTER_MS)) await load();
    return keys.get(kid);
  };

  return async (request) => {
    // workers.dev skips an Access app on a custom domain: refused, but for the one host an app covers.
    try {
      const host = new URL(request.url).hostname.toLowerCase();
      if (host.endsWith(".workers.dev") && host !== cfg.workersDevHost) return undefined;
    } catch {
      return undefined;
    }
    const jwt = request.headers.get("cf-access-jwt-assertion");
    const parts = jwt?.split(".");
    if (!parts || parts.length !== 3) return undefined;
    try {
      const header = b64urlJson(parts[0]!) as { alg?: string; kid?: string };
      if (header?.alg !== "RS256" || typeof header.kid !== "string") return undefined;
      const key = await keyFor(header.kid);
      if (!key) return undefined;
      const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
      if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]!), signed))) return undefined;
      const p = b64urlJson(parts[1]!) as CfAccessPayload;
      const sec = Math.floor(now() / 1000);
      if (typeof p.exp !== "number" || p.exp < sec) return undefined;
      if (typeof p.nbf === "number" && p.nbf > sec + 60) return undefined;
      if (p.iss !== issuer) return undefined;
      const auds = Array.isArray(p.aud) ? p.aud : p.aud ? [p.aud] : [];
      if (!auds.includes(cfg.aud)) return undefined;
      // A machine's token names it and nobody else: it never passes as a person.
      if (p.service !== undefined) {
        if (typeof p.service !== "string" || !MACHINE_ID.test(p.service)) return undefined;
        const owner = emailOf(p.owner);
        // An owner claim that isn't an email is a token we don't understand: refused, not shared.
        if (p.owner !== undefined && !owner) return undefined;
        return owner ? { service: p.service, machine: true, owner } : { service: p.service, machine: true };
      }
      const email = typeof p.email === "string" && p.email.includes("@") ? p.email.toLowerCase() : undefined;
      if (email) return emails && !emails.has(email) ? undefined : { email };
      const service = typeof p.common_name === "string" && p.common_name.trim() ? p.common_name.trim() : undefined;
      return service ? { service } : undefined;
    } catch {
      return undefined;
    }
  };
}

