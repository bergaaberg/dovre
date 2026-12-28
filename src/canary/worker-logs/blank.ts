/**
 * What a log line may show: addresses, tokens and query strings blanked, control characters gone,
 * cut to size. Logs carry whatever an app printed, and a page may be shared or read by an agent.
 */

/** Words that make the value after them a secret, in `key=value`, `key: value` or `"key":"value"`. */
const SECRET_KEY = "(?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|api[_-]?key|apikey|auth|authorization|cookie|session|signature|sig|private[_-]?key|client[_-]?secret|p256dh)";

const RULES: [RegExp, string][] = [
  // Before the pairs below, which would take "Bearer" itself for the value and leave the token.
  [/\b(Bearer|Basic|Token)\s+[\w.~+/=-]{8,}/gi, "$1 [token]"],
  [new RegExp(`("${SECRET_KEY}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, "gi"), '$1"[blanked]"'],
  [new RegExp(`\\b(${SECRET_KEY}\\s*[=:]\\s*)(?!\\[|(?:Bearer|Basic|Token) \\[)[^\\s,;&"'}]+`, "gi"), "$1[blanked]"],
  [/\beyJ[\w-]{6,}\.[\w-]{6,}(\.[\w-]+)?/g, "[token]"],
  [/\b(sk|pk|rk)[-_](live|test|proj|ant)?[-_]?[\w-]{12,}/g, "[token]"],
  [/\b(ghp|gho|ghu|ghs|ghr|github_pat|xox[abpr]|glpat|npm|whsec|re)_[\w-]{10,}/g, "[token]"],
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[address]"],
  // A query string: from a ? with a = after it, up to the next space or quote.
  [/\?[^\s"'<>?]*=[^\s"'<>]*/g, "?…"],
];

/** `t` as it may be shown, on one line unless `lines`, at most `max` characters. */
export function blank(t: unknown, max: number, lines = false): string {
  let s = typeof t === "string" ? t : t === undefined || t === null ? "" : typeof t === "object" ? JSON.stringify(t) : String(t);
  // Cut long input early: the rules are linear, but there's no point in reading a megabyte.
  s = s.slice(0, Math.max(max * 4, 2000));
  for (const [re, to] of RULES) s = s.replace(re, to);
  s = s.replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
  s = lines
    ? s.replace(/\r\n?/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]+/g, " ").replace(/\n{3,}/g, "\n\n")
    : s.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ");
  s = s.trim();
  return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s;
}

/**
 * `blank`, in a form the block validators take. They refuse markup, `style=` and `data:`, all of
 * which logs are full of, so a look-alike stands in and the line still reads as it was written.
 */
export function shown(t: unknown, max: number, fallback = "—"): string {
  const s = blank(t, max)
    .replace(/<(?=[/a-zA-Z!])/g, "‹")
    .replace(/\b(style\s*)=/gi, "$1＝")
    .replace(/\b(javascript|data|vbscript)(\s*):/gi, "$1$2：");
  return s || fallback;
}
