/**
 * External local MCP client tokens (dovre#595): revocable tokens for agents Dovre didn't start
 * (Antigravity, Claude Code, Codex, omp, Rex). Only the SHA-256 hash is kept; the token itself
 * is shown once when made on Settings → Agents.
 */
import type { D1 } from "./db.ts";

export const MCP_SCOPES = ["read", "work"] as const;
export type McpScopeName = (typeof MCP_SCOPES)[number];

export const MCP_TOKEN_PREFIX = "dvm_";

export type McpToken = {
  id: number;
  name: string;
  scope: McpScopeName;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

async function sha256(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

function freshToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return MCP_TOKEN_PREFIX + btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A client's name: 1–64 letters, digits, spaces, dots, dashes or underscores. */
export function nameOk(s: unknown): s is string {
  return typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(s);
}

/** A token's scope: read-only lookups ("read") or read + pack tools ("work"). */
export function scopeOk(s: unknown): s is McpScopeName {
  return s === "read" || s === "work";
}

/** Creates an external MCP token; the plaintext token is returned once and never stored. */
export async function createMcpToken(db: D1, name: string, scope: McpScopeName = "read", now = new Date()): Promise<string> {
  if (!nameOk(name)) throw new Error("A name is 1–64 letters, digits, spaces, dots, dashes or underscores.");
  if (!scopeOk(scope)) throw new Error("Scope must be read or work.");
  const token = freshToken();
  await db.prepare("INSERT INTO mcp_tokens (name, scope, hash, created_at) VALUES (?, ?, ?, ?)").bind(name, scope, await sha256(token), now.toISOString()).run();
  return token;
}

/** Lists all external MCP tokens (newest last, matching ingest tokens). */
export async function listMcpTokens(db: D1): Promise<McpToken[]> {
  const { results } = await db.prepare("SELECT id, name, scope, created_at, last_used_at, revoked_at FROM mcp_tokens ORDER BY id").all<{
    id: number;
    name: string;
    scope: string;
    created_at: string;
    last_used_at: string | null;
    revoked_at: string | null;
  }>();
  return results.map((r) => ({ ...r, scope: scopeOk(r.scope) ? r.scope : "read" }));
}

/** Revokes an external MCP token; returns true if a live token was revoked. */
export async function revokeMcpToken(db: D1, id: number, now = new Date()): Promise<boolean> {
  const r = await db.prepare("UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now.toISOString(), id).run();
  return r.meta.changes > 0;
}

/** Checks a Bearer token against live external MCP tokens and throttles last_used_at updates to once/minute. */
export async function checkMcpToken(db: D1, token: string | undefined, now = new Date()): Promise<{ id: number; name: string; scope: McpScopeName } | undefined> {
  if (!token || !token.startsWith(MCP_TOKEN_PREFIX) || token.length > 128) return undefined;
  const hash = await sha256(token);
  const row = await db.prepare("SELECT id, name, scope, last_used_at FROM mcp_tokens WHERE hash = ? AND revoked_at IS NULL").bind(hash).first<{
    id: number;
    name: string;
    scope: string;
    last_used_at: string | null;
  }>();
  if (!row) return undefined;
  if (!row.last_used_at || now.getTime() - Date.parse(row.last_used_at) > 60_000) {
    await db.prepare("UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?").bind(now.toISOString(), row.id).run();
  }
  return { id: row.id, name: row.name, scope: scopeOk(row.scope) ? row.scope : "read" };
}
