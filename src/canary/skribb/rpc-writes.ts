/**
 * What an operator may do through Skribb's `Ops` entrypoint, keyed by the path it's posted to:
 * the method, what it's sent, and what its outcomes mean. Skribb checks the operator itself.
 */
export type WriteMethod = "suspender" | "gjenopprett" | "gjenopprettKonto" | "pakke" | "opphevSperre";
export type Written = { outcome?: string; detail?: string | null; reached?: unknown; of?: unknown; failed?: unknown };
export type Write = { method: WriteMethod; query: Record<string, string>; ok: (done: Written) => string; refused: string };

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;
const NO_ACCOUNT = "Skribb found no such account. Nothing changed.";

/** A pause that didn't reach every publication's CMS says so. */
const reach = ({ reached, of }: Written) =>
  whole(reached) && whole(of) && reached < of ? ` It reached ${reached} of ${of} publications; sessions on the rest end within two hours.` : "";

/** Publications whose features didn't follow the package. */
function missed({ failed }: Written): string {
  const names = Array.isArray(failed) ? failed.filter((s): s is string => typeof s === "string" && /^[a-z0-9-]{1,63}$/.test(s)) : [];
  return names.length > 0 ? ` It didn't reach ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}, so check there.` : "";
}

export function writeFor(path: string, body: Readonly<Record<string, unknown>>): Write | undefined {
  if (path === "/ops/email/unblock") {
    const { address } = body;
    return typeof address === "string" && address.length > 0 && address.length <= 320
      ? {
          method: "opphevSperre",
          query: { adresse: address },
          ok: () => "Skribb sends to this address again. If Cloudflare's own list still blocks it, clear it there too.",
          refused: "The address wasn't blocked. Nothing changed.",
        }
      : undefined;
  }
  const [, id, what] = /^\/ops\/accounts\/([a-zA-Z0-9-]{1,64})\/(status|restore|plan)$/.exec(path) ?? [];
  if (!id) return undefined;
  if (what === "status") {
    if (body.status === "paused") return { method: "suspender", query: { writerId: id }, ok: (d) => `Account paused.${reach(d)}`, refused: NO_ACCOUNT };
    if (body.status === "active") return { method: "gjenopprett", query: { writerId: id }, ok: (d) => `Account resumed.${reach(d)}`, refused: NO_ACCOUNT };
    return undefined;
  }
  if (what === "restore") {
    const { type } = body;
    return type === "writer" || type === "reader"
      ? {
          method: "gjenopprettKonto",
          query: { type, id },
          ok: () => (type === "writer" ? "Account restored. Its prices and visibility have to be set up again." : "Reader account restored."),
          refused: "That account isn't being deleted. Nothing changed.",
        }
      : undefined;
  }
  const { plan } = body;
  return typeof plan === "string" && /^[a-z0-9_-]{0,16}$/.test(plan)
    ? {
        method: "pakke",
        query: { writerId: id, plan },
        ok: (d) => `${plan ? "Package changed." : "Package removed."}${missed(d)}`,
        refused: "Skribb refused, so nothing changed: Stripe manages the subscription, or there's no publication to put a package on.",
      }
    : undefined;
}
