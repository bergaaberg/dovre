/** Text from another app, made safe for the block validators (`blocks/validate-actions.ts`). */
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const TAG_RE = /<\/?[a-zA-Z!][^>]*>/g;
const BAD_SCHEME_RE = /\b(?:javascript|data|vbscript)\s*:/gi;

/** Strip control chars, raw tags, and unsafe schemes so remote ops data stays safe for block validation. */
export function sanitizeOpsText(raw: string | undefined, max = 120, fallback = "—"): string {
  const cleaned = (raw ?? "")
    .replace(CONTROL_RE, " ")
    .replace(TAG_RE, "")
    .replace(/\bstyle\s*=/gi, "")
    .replace(BAD_SCHEME_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, max) : fallback;
}

export function safeOpsId(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "item";
}
