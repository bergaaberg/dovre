/**
 * Composable auth adapter for the canary (`local` token cookie or `hosted` Access/OIDC JWT) (#690).
 * Delegates verification to `src/access.ts` and fails closed when hosted auth is unconfigured.
 */
import {
  type AccessVerifier,
  accessConfigOf,
  createAccessVerifier,
  isLocal,
  publicOriginOf,
  sameSecret,
  secureCookie,
} from "../access.ts";

export type CanaryAuthMode = "local" | "hosted";

export type CanaryAuthResult =
  | { kind: "allow"; viewer: string; mode: CanaryAuthMode; publicOrigin?: string }
  | { kind: "login"; redirect: string; cookie: { name: string; value: string; secure: boolean } }
  | { kind: "deny"; status: 404 };

export type CanaryAuth = {
  readonly mode: CanaryAuthMode;
  readonly publicOrigin?: string;
  authenticate(request: Request, url: URL): Promise<CanaryAuthResult>;
};

export type LocalAuthOptions = {
  publicOrigin?: string;
  viewer?: string;
};

const CANARY_COOKIE = "dovre_canary";

function cookieOf(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(/;\s*/)) {
    const at = part.indexOf("=");
    if (at <= 0 || part.slice(0, at) !== name) continue;
    try {
      return decodeURIComponent(part.slice(at + 1));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Local mode: localhost (or exact `PUBLIC_ORIGIN`) + `dovre_canary` launch-token cookie. */
export function localTokenAuth(token: string, opts?: LocalAuthOptions): CanaryAuth {
  const publicOrigin = opts?.publicOrigin ? publicOriginOf(opts.publicOrigin) : undefined;
  const viewer = (opts?.viewer ?? "local").trim().toLowerCase() || "local";

  return {
    mode: "local",
    ...(publicOrigin ? { publicOrigin } : {}),
    async authenticate(request, url) {
      if (!isLocal(request, publicOrigin)) return { kind: "deny", status: 404 };
      if (url.pathname === "/login" && sameSecret(url.searchParams.get("tk") ?? undefined, token)) {
        return {
          kind: "login",
          redirect: "/",
          cookie: {
            name: CANARY_COOKIE,
            value: token,
            secure: secureCookie(request, publicOrigin),
          },
        };
      }
      if (!sameSecret(cookieOf(request, CANARY_COOKIE), token)) return { kind: "deny", status: 404 };
      return {
        kind: "allow",
        viewer,
        mode: "local",
        ...(publicOrigin ? { publicOrigin } : {}),
      };
    },
  };
}

/** Hosted mode: person-only JWT verification (never allows service/machine tokens). Fails closed when unset. */
export function hostedAccessAuth(verify: AccessVerifier | undefined): CanaryAuth {
  if (!verify) {
    return {
      mode: "hosted",
      async authenticate() {
        return { kind: "deny", status: 404 };
      },
    };
  }
  return {
    mode: "hosted",
    async authenticate(request) {
      const who = await verify(request).catch(() => undefined);
      const email = who?.email?.trim().toLowerCase();
      if (!email) return { kind: "deny", status: 404 };
      return { kind: "allow", viewer: email, mode: "hosted" };
    },
  };
}

/** Build hosted Access/OIDC auth from Worker env bindings; fails closed when incomplete. */
export function hostedAccessAuthFromEnv(
  env: Parameters<typeof accessConfigOf>[0],
  overrides?: Pick<Parameters<typeof createAccessVerifier>[0], "fetchFn" | "now" | "waitMs">,
): CanaryAuth {
  const cfg = accessConfigOf(env);
  if (!cfg) return hostedAccessAuth(undefined);
  return hostedAccessAuth(createAccessVerifier({ ...cfg, ...overrides }));
}
