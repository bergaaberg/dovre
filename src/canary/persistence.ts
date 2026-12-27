/**
 * D1/KV persistence boundaries for canary packs (#666).
 * Type-only dependency on `D1` so `workerd` bundling stays clean.
 */
import type { D1 } from "../db.ts";

export type CanaryKv = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
};

export type CanaryMigration = {
  id: string;
  sql: string;
};

const PACK_ID_RE = /^[a-z][a-z0-9-]*$/;
const CONTROL_BIDI_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const MIGRATION_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;

function assertPackId(packId: string): string {
  if (!PACK_ID_RE.test(packId)) {
    throw new Error(`Invalid canary pack id "${packId}"`);
  }
  return packId;
}

function assertKvKey(key: string): string {
  if (!key || key.length > 200 || CONTROL_BIDI_RE.test(key)) {
    throw new Error("Invalid KV key");
  }
  return key;
}

/** Lightweight in-memory KV honoring optional `expirationTtl` seconds. */
export function createMemoryKv(opts?: { now?: () => number }): CanaryKv {
  const now = opts?.now ?? Date.now;
  const store = new Map<string, { value: string; expiresAt: number | null }>();
  return {
    async get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt !== null && now() >= entry.expiresAt) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    async put(key, value, putOpts) {
      const ttl = putOpts?.expirationTtl;
      const expiresAt = ttl !== undefined && Number.isFinite(ttl) && ttl > 0
        ? now() + ttl * 1000
        : null;
      store.set(key, { value, expiresAt });
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

/** Namespace every KV key under `<packId>:` to isolate pack state. */
export function scopedKv(kv: CanaryKv, packId: string): CanaryKv {
  const id = assertPackId(packId);
  const prefix = `${id}:`;
  return {
    get: (key) => kv.get(prefix + assertKvKey(key)),
    put: (key, value, opts) => kv.put(prefix + assertKvKey(key), value, opts),
    delete: (key) => kv.delete(prefix + assertKvKey(key)),
  };
}

/** Ensure pack SQL only mutates tables/indexes prefixed with `<pack_id>_`. */
export function validatePackMigrationSql(packId: string, sql: string): void {
  const id = assertPackId(packId);
  const prefix = `${id.replaceAll("-", "_")}_`;
  const trimmed = sql.trim();
  if (!trimmed) throw new Error(`Empty migration SQL for pack "${id}"`);
  if (/\b(?:ATTACH|DETACH|PRAGMA)\b/i.test(trimmed)) {
    throw new Error(`Forbidden SQL statement in migration for pack "${id}"`);
  }
  const targets: string[] = [];
  for (const m of trimmed.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)/gi)) {
    targets.push(m[1]);
  }
  for (const m of trimmed.matchAll(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+ON\s+([a-zA-Z_][a-zA-Z0-9_]*))?/gi)) {
    targets.push(m[1]);
    if (m[2]) targets.push(m[2]);
  }
  for (const m of trimmed.matchAll(/\bALTER\s+TABLE\s+([a-zA-Z_][a-zA-Z0-9_]*)/gi)) {
    targets.push(m[1]);
  }
  if (targets.length === 0) {
    throw new Error(`Migration for pack "${id}" must target a ${prefix}* table or index`);
  }
  for (const name of targets) {
    if (!name.startsWith(prefix)) {
      throw new Error(`Migration for pack "${id}" targets "${name}", expected prefix "${prefix}"`);
    }
  }
}

/** Apply unapplied pack migrations once each, in order, tracked in `canary_pack_migrations`. */
export async function applyCanaryMigrations(
  db: D1,
  packId: string,
  migrations: readonly CanaryMigration[],
  opts?: { now?: () => number },
): Promise<string[]> {
  const id = assertPackId(packId);
  const now = opts?.now ?? Date.now;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS canary_pack_migrations (pack_id TEXT NOT NULL, id TEXT NOT NULL, applied_at INTEGER NOT NULL, PRIMARY KEY (pack_id, id))",
    )
    .run();
  const existing = await db
    .prepare("SELECT id FROM canary_pack_migrations WHERE pack_id = ?")
    .bind(id)
    .all<{ id: string }>();
  const done = new Set(existing.results.map((r) => r.id));
  const applied: string[] = [];
  for (const migration of migrations) {
    if (!MIGRATION_ID_RE.test(migration.id)) {
      throw new Error(`Invalid migration id "${migration.id}" for pack "${id}"`);
    }
    if (done.has(migration.id)) continue;
    validatePackMigrationSql(id, migration.sql);
    const statements = migration.sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await db.prepare(stmt).run();
    }
    await db
      .prepare("INSERT INTO canary_pack_migrations (pack_id, id, applied_at) VALUES (?, ?, ?)")
      .bind(id, migration.id, now())
      .run();
    done.add(migration.id);
    applied.push(migration.id);
  }
  return applied;
}

/** D1-backed KV store with lazy `canary_kv` table creation and TTL expiry (#695). */
export function d1Kv(db: D1, opts?: { now?: () => number }): CanaryKv {
  const now = opts?.now ?? Date.now;
  let ready: Promise<void> | undefined;
  const ensure = () => {
    if (!ready) {
      ready = db
        .prepare(
          "CREATE TABLE IF NOT EXISTS canary_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)",
        )
        .run()
        .then(() => undefined)
        .catch((err) => {
          ready = undefined;
          throw err;
        });
    }
    return ready;
  };
  return {
    async get(key) {
      await ensure();
      const row = await db
        .prepare("SELECT value, expires_at FROM canary_kv WHERE key = ?")
        .bind(key)
        .first<{ value: string; expires_at: number | null }>();
      if (!row) return null;
      if (row.expires_at !== null && now() >= row.expires_at) {
        await db.prepare("DELETE FROM canary_kv WHERE key = ?").bind(key).run();
        return null;
      }
      return row.value;
    },
    async put(key, value, putOpts) {
      await ensure();
      const ttl = putOpts?.expirationTtl;
      const expiresAt = ttl !== undefined && Number.isFinite(ttl) && ttl > 0
        ? now() + ttl * 1000
        : null;
      await db
        .prepare("INSERT OR REPLACE INTO canary_kv (key, value, expires_at) VALUES (?, ?, ?)")
        .bind(key, value, expiresAt)
        .run();
    },
    async delete(key) {
      await ensure();
      await db.prepare("DELETE FROM canary_kv WHERE key = ?").bind(key).run();
    },
  };
}
