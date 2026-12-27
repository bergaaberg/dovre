/**
 * What an operator may do through Skribb's `Ops` entrypoint, keyed by the path it's posted to:
 * the method, what it's sent, and what its outcomes mean. Skribb checks the operator itself.
 */
export type WriteMethod =
  | "suspender" | "gjenopprett" | "gjenopprettKonto" | "pakke" | "opphevSperre"
  | "postboksLes" | "arkiver" | "svar" | "rapport" | "innvilgAdresse" | "avslaAdresse"
  | "nyHendelse" | "oppdaterHendelse" | "losHendelse" | "gjenapneHendelse" | "slettHendelse"
  | "mediaStatus";
export type Written = { outcome?: string; detail?: string | null; reached?: unknown; of?: unknown; failed?: unknown };
export type Write = { method: WriteMethod; query: Record<string, string | boolean | string[]>; ok: (done: Written) => string; refused: string };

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

/** Skribb's own lines on why it didn't, said in English. Only for lines it's known to send. */
const WHY: Record<string, string> = {
  "Svaret var tomt eller for langt.": "The reply was empty or too long for Skribb. Nothing was sent.",
  "Ingen melding med den iden.": "The message isn't there any more. Nothing changed.",
  "Avsenderen er en maskinadresse.": "The sender is a machine address that nobody reads. Nothing was sent.",
  "Utsendingen feilet.": "The reply didn't go out, because sending failed. Try again in a while.",
  "Fant ikke søknaden.": "Skribb couldn't find the application. Nothing changed.",
  "Søknaden var allerede avgjort.": "The application was already decided. Nothing changed.",
  "Adressen var allerede tatt.": "The address is already promised to someone else, so decline this one instead. Nothing changed.",
  "Skriv en begrunnelse for avslaget.": "A decline needs a reason, within Skribb's limit. Nothing changed.",
  "Ingen hendelse med den iden.": "The incident isn't there any more. Nothing changed.",
  "Fant ikke hendelsen.": "Skribb couldn't find the incident. Nothing changed.",
  "KV-navnerommet for hendelser er ikke bundet i dette miljøet.": "Skribb has nowhere to keep incidents: skribb-web lacks its STATUS_INCIDENTS binding. Nothing was published.",
  "Skriv en overskrift.": "It needs a headline. Nothing was published.",
  "Velg alvorlighet.": "It needs a severity. Nothing was published.",
  "Skriv en melding.": "Write the message first. Nothing was published.",
};
export const whyNot = (done: Written | null): string | undefined => (done?.detail && Object.hasOwn(WHY, done.detail) ? WHY[done.detail] : undefined);

const BRIEF: Record<string, string> = { pending: "The brief is waiting again.", attached: "Marked as attached.", skipped: "Skipped." };
const MOVED: Record<string, string> = { handled: "Marked as handled.", dismissed: "Dismissed.", new: "Reopened." };

function mailboxWrite(path: string, body: Readonly<Record<string, unknown>>): Write | undefined {
  const [, what, id, verb] = /^\/ops\/(messages|reports|applications)\/([a-zA-Z0-9_-]{1,64})\/(read|archive|reply|move|grant|decline)$/.exec(path) ?? [];
  if (!id) return undefined;
  const { archived, text, status, reason } = body;
  const refused = "Skribb refused. Nothing changed.";
  switch (`${what}/${verb}`) {
    case "messages/read":
      return { method: "postboksLes", query: { id }, ok: () => "Marked as read.", refused };
    case "messages/archive":
      return typeof archived === "boolean" ? { method: "arkiver", query: { id, arkivert: archived }, ok: () => (archived ? "Archived." : "Back in the inbox."), refused } : undefined;
    case "messages/reply":
      return typeof text === "string" && text.trim() ? { method: "svar", query: { id, body: text }, ok: () => "The reply is sent, and kept with the message.", refused } : undefined;
    case "reports/move":
      return typeof status === "string" && Object.hasOwn(MOVED, status) ? { method: "rapport", query: { id, status }, ok: () => MOVED[status]!, refused } : undefined;
    case "applications/grant":
      return { method: "innvilgAdresse", query: { id }, ok: () => "Granted. The writer has been told, and can now pay and switch.", refused };
    case "applications/decline":
      return typeof reason === "string" && reason.trim() ? { method: "avslaAdresse", query: { id, begrunnelse: reason }, ok: () => "Declined. The writer has been sent the reason.", refused } : undefined;
    default:
      return undefined;
  }
}

/** Everything here is on status.skribb.no within the minute. */
function incidentWrite(path: string, body: Readonly<Record<string, unknown>>): Write | undefined {
  const refused = "Skribb refused. Nothing changed.";
  const { title, severity, services, text } = body;
  if (path === "/ops/incidents") {
    if (typeof title !== "string" || !title.trim() || typeof severity !== "string" || !severity || typeof text !== "string") return undefined;
    if (!Array.isArray(services) || !services.every((s) => typeof s === "string")) return undefined;
    return { method: "nyHendelse", query: { tittel: title, alvorlighet: severity, tjenester: services, melding: text }, ok: () => "Published. It's on status.skribb.no within the minute.", refused };
  }
  const [, id, verb] = /^\/ops\/incidents\/([a-zA-Z0-9_-]{1,64})\/(update|resolve|reopen|delete)$/.exec(path) ?? [];
  if (!id) return undefined;
  switch (verb) {
    case "update":
      return typeof text === "string" && text.trim() ? { method: "oppdaterHendelse", query: { id, melding: text }, ok: () => "The message is public within the minute.", refused } : undefined;
    case "resolve":
      return typeof text === "string" ? { method: "losHendelse", query: { id, melding: text }, ok: () => "Marked as resolved.", refused } : undefined;
    case "reopen":
      return { method: "gjenapneHendelse", query: { id }, ok: () => "Running again.", refused };
    default:
      return { method: "slettHendelse", query: { id }, ok: () => "Deleted, and gone from the public history.", refused };
  }
}

export function writeFor(path: string, body: Readonly<Record<string, unknown>>): Write | undefined {
  if (path.startsWith("/ops/incidents")) return incidentWrite(path, body);
  if (path === "/ops/briefs") {
    const { handle, slug, status } = body;
    if (typeof handle !== "string" || !/^[a-z0-9-]{1,63}$/.test(handle) || typeof slug !== "string" || !/^[a-z0-9-]{1,200}$/.test(slug)) return undefined;
    if (typeof status !== "string" || !Object.hasOwn(BRIEF, status)) return undefined;
    return { method: "mediaStatus", query: { handle, slug, status }, ok: () => BRIEF[status]!, refused: "Skribb has no such brief. Nothing changed." };
  }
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
  if (!id) return mailboxWrite(path, body);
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
