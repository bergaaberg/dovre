/**
 * What a pack lets agents look up in its app (Pack.lookups): read-only, run when an agent's MCP
 * call asks (src/mcp.ts), its result plain text, capped, for that call only.
 */

/** Most one result keeps. */
export const MAX_RESULT = 4000;

/** A lookup as it's offered and its call checked (registry lookupsFrom). */
export type LookupSpec = { kind: string; /** The pack's name. */ app: string; when: string; fields: { name: string; about: string; required: boolean; max: number }[] };
export type Lookup = {
  kind: string;
  args: Record<string, string>;
  /** Hosted (#544): whom the answer is for; the Worker runs the lookup as them. */
  who?: string;
};
/** Where lookups come from: the packs here, or hosted the Worker's (src/hosted/lookups.ts). */
export type Lookups = { specs(): LookupSpec[] | Promise<LookupSpec[]>; run(l: Lookup): Promise<{ text: string; error?: boolean }> };

/** A lookup's result as it's handed on: plain text, capped. */
export function resultOf(text: unknown): string {
  return (typeof text === "string" ? text : "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, MAX_RESULT);
}

