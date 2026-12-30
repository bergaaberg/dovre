/**
 * The key an agent gets for the one task it was started on (`agent-tools.ts`). Dovre keeps its hash, so a
 * restart doesn't cut the agent off. The key itself is only ever in a file for the agent to read: Rex saves
 * a pane's command and environment, and other programs can see both. The file goes when the key is first used,
 * or for a program that reads it on every call (`cli`), when the run is over.
 */
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sameSecret } from "../access.ts";
import type { Agent } from "../bridge/rex.ts";
import type { D1 } from "../db.ts";

const KEY = /^dvr_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;
const FILE = /^([0-9a-f]{16})\.(?:json|key)$/;

export type Run = { id: string; taskId: number; agent: string };
type Row = { id: string; task_id: number; agent: string; hash: string };

const random = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes)));
const hashOf = async (key: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))).toString("hex");

export async function createRunKeys(o: { db: D1; dir: string; url: string; cli?: boolean; now: () => number }) {
  const { db } = o;
  const dir = resolve(o.dir);
  const forget = (id: string) => { for (const ext of ["json", "key"]) rmSync(join(dir, `${id}.${ext}`), { force: true }); };

  const newKey = (id: string) => `dvr_${id}_${random(32).toString("base64url")}`;

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const live = new Set((await db.prepare("SELECT id FROM tasks_run_keys WHERE ended_at IS NULL").all<{ id: string }>()).results.map((r) => r.id));
  for (const name of readdirSync(dir)) {
    const id = FILE.exec(name)?.[1];
    if (id && !live.has(id)) forget(id);
  }

  return {
    /** Made before the agent starts, as it may ask for its task before Rex has answered. */
    async make(taskId: number, agent: Agent): Promise<{ id: string; file: string }> {
      const id = random(8).toString("hex");
      const key = newKey(id);
      await db.prepare("INSERT INTO tasks_run_keys (id, task_id, agent, hash, made_at) VALUES (?, ?, ?, ?, ?)").bind(id, taskId, agent, await hashOf(key), o.now()).run();
      // Claude Code reads its servers from a file; `mcp-stdio.ts` and an instance's own program read the key alone.
      const servers = agent === "claude" && !o.cli;
      const file = join(dir, `${id}.${servers ? "json" : "key"}`);
      const text = servers ? JSON.stringify({ mcpServers: { dovre: { type: "http", url: o.url, headers: { Authorization: `Bearer ${key}` } } } }) : key;
      writeFileSync(file, text, { mode: 0o600, flag: "wx" });
      return { id, file };
    },

    /** The agent is open: it's the only one that can say anything about the task now. */
    async started(id: string, taskId: number): Promise<void> {
      const { results } = await db.prepare("SELECT id FROM tasks_run_keys WHERE task_id = ? AND id <> ?").bind(taskId, id).all<{ id: string }>();
      for (const r of results) forget(r.id);
      await db.prepare("DELETE FROM tasks_run_keys WHERE task_id = ? AND id <> ?").bind(taskId, id).run();
    },

    /** No agent got it. */
    async drop(id: string): Promise<void> {
      forget(id);
      await db.prepare("DELETE FROM tasks_run_keys WHERE id = ?").bind(id).run();
    },

    /** The task was started again, and the session that had it is still open: it can hand it back again. */
    async again(taskId: number, agent: Agent): Promise<void> {
      if (o.cli) {
        // The session knows where its file is, and that went with the old key.
        const row = await db.prepare("SELECT id FROM tasks_run_keys WHERE task_id = ? AND agent = ?").bind(taskId, agent).first<{ id: string }>();
        if (!row) return;
        const key = newKey(row.id);
        await db.prepare("UPDATE tasks_run_keys SET hash = ?, ended_at = NULL WHERE id = ?").bind(await hashOf(key), row.id).run();
        return writeFileSync(join(dir, `${row.id}.key`), key, { mode: 0o600 });
      }
      await db.prepare("UPDATE tasks_run_keys SET ended_at = NULL WHERE task_id = ? AND agent = ?").bind(taskId, agent).run();
    },

    async end(taskId: number): Promise<void> {
      const { results } = await db.prepare("SELECT id FROM tasks_run_keys WHERE task_id = ?").bind(taskId).all<{ id: string }>();
      for (const r of results) forget(r.id);
      await db.prepare("UPDATE tasks_run_keys SET ended_at = ? WHERE task_id = ? AND ended_at IS NULL").bind(o.now(), taskId).run();
    },

    /** Whose key it is, or undefined for one that isn't, or that has ended. */
    async of(key: string): Promise<Run | undefined> {
      const id = KEY.exec(key)?.[1];
      if (!id) return undefined;
      const row = await db.prepare("SELECT id, task_id, agent, hash FROM tasks_run_keys WHERE id = ? AND ended_at IS NULL").bind(id).first<Row>();
      if (!row || !sameSecret(await hashOf(key), row.hash)) return undefined;
      if (!o.cli) forget(id);
      return { id, taskId: Number(row.task_id), agent: row.agent };
    },
  };
}

export type RunKeys = Awaited<ReturnType<typeof createRunKeys>>;
