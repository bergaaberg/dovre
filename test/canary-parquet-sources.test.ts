import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { localLive } from "../scripts/canary-live.ts";
import { createHostedWorker, type HostedBindings } from "../src/canary/hosted-worker.ts";
import { openView, workspace } from "../src/canary/pack.ts";
import {
  composePlugins,
  createParquetEngine,
  parquetPlugin,
  r2ParquetSource,
  type ParquetListing,
  type R2Bucket,
} from "../src/canary/plugins.ts";
import { dirParquetSource } from "../src/canary/plugins/parquet-fs.ts";
import { resolver } from "../src/canary/resolve.ts";
import { openDb } from "../src/db.ts";
import { buildParquetFixture } from "./parquet-fixture.ts";

let cachedMods:
  | {
      resolveWasm: WebAssembly.Module;
      parquetWasm: WebAssembly.Module;
      tableWasm: WebAssembly.Module;
      parquetEngine: ReturnType<typeof createParquetEngine>;
    }
  | undefined;

function loadMods(t: TestContext) {
  if (
    !existsSync("dist/canary/resolve.wasm") ||
    !existsSync("dist/canary/parquet.wasm") ||
    !existsSync("dist/canary/table.wasm")
  ) {
    t.skip("dist/canary/*.wasm not built (run pnpm canary:build first)");
    return undefined;
  }
  if (!cachedMods) {
    const resolveWasm = new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"));
    const parquetWasm = new WebAssembly.Module(readFileSync("dist/canary/parquet.wasm"));
    const tableWasm = new WebAssembly.Module(readFileSync("dist/canary/table.wasm"));
    cachedMods = {
      resolveWasm,
      parquetWasm,
      tableWasm,
      parquetEngine: createParquetEngine(parquetWasm),
    };
  }
  return cachedMods;
}

function fakeR2(entries: Record<string, Uint8Array>) {
  const getCalls: { key: string; range?: { suffix?: number; offset?: number; length?: number } }[] = [];
  const bucket: R2Bucket = {
    async list(opts) {
      const prefix = opts?.prefix ?? "";
      const limit = opts?.limit ?? 1000;
      // Like R2: keys in order, a subfolder folded into one entry that counts toward the page.
      const seen = new Set<string>();
      const all = Object.keys(entries).filter((k) => k.startsWith(prefix)).sort().flatMap((key) => {
        const cut = opts?.delimiter ? key.indexOf(opts.delimiter, prefix.length) : -1;
        if (cut === -1) return [{ key, folder: false }];
        const folder = key.slice(0, cut + 1);
        if (seen.has(folder)) return [];
        seen.add(folder);
        return [{ key: folder, folder: true }];
      });
      const start = Number(opts?.cursor ?? 0);
      const objects = all.slice(start, start + limit).filter((e) => !e.folder)
        .map(({ key }) => ({ key, size: entries[key].byteLength, uploaded: new Date("2026-12-27T00:00:00Z") }));
      return start + limit < all.length
        ? { objects, truncated: true, cursor: String(start + limit) }
        : { objects, truncated: false };
    },
    async get(key, opts) {
      getCalls.push({ key, ...(opts?.range ? { range: opts.range } : {}) });
      const buf = entries[key];
      if (!buf) return null;
      let slice = buf;
      if (opts?.range?.suffix !== undefined) {
        const len = Math.min(buf.byteLength, Math.max(0, opts.range.suffix));
        slice = buf.subarray(buf.byteLength - len);
      }
      return {
        size: slice.byteLength,
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
        },
      };
    },
  };
  return { bucket, getCalls };
}

function padParquetFile(fixture: Uint8Array, padBytes: number): Uint8Array {
  const out = new Uint8Array(padBytes + fixture.byteLength);
  out.set(fixture, padBytes);
  return out;
}

const b64url = (data: string | Uint8Array) =>
  Buffer.from(data).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

async function makeJwtSigner(kid: string, issuer: string, aud: string) {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pubJwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, alg: "RS256", use: "sig" };
  const jwksFetch: typeof fetch = async () => new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
  const sign = async (claims: Record<string, unknown>) => {
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
    const nowSec = Math.floor(Date.now() / 1000);
    const body = b64url(JSON.stringify({ iss: issuer, aud, exp: nowSec + 300, ...claims }));
    const input = new TextEncoder().encode(`${header}.${body}`);
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, input));
    return `${header}.${body}.${b64url(sig)}`;
  };
  return { jwksFetch, sign };
}

test("r2ParquetSource reads small files in full and emits formula-safe CSV via table.wasm", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const pq = buildParquetFixture({ names: ["=SUM(A1)", "gamma"] });
  const { bucket, getCalls } = fakeR2({ "exports/events_2026.parquet": pq });
  const source = r2ParquetSource(bucket, { prefix: "/exports" });
  const composed = composePlugins([parquetPlugin({ wasm: mods.parquetWasm, source, tableWasm: mods.tableWasm })]);
  const ws = workspace("R2 Parquet", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);

  const list = await openView(ws, "packs parquet");
  assert.ok(list.view?.blocks?.some((b) => b.kind === "table" && b.rows.some((r) => r.command === "packs parquet file events_2026.parquet")));

  const detail = await openView(ws, "packs parquet file events_2026.parquet");
  assert.equal(getCalls.length, 1);
  assert.equal(getCalls[0].range, undefined, "small file should be fetched in full");
  const csvBlock = detail.view?.blocks?.find((b) => b.kind === "surface" && b.id === "parquet-csv");
  assert.ok(csvBlock && csvBlock.kind === "surface");
  assert.ok(csvBlock.fallback.includes("'=SUM(A1)"), `expected formula neutralization in CSV, got: ${csvBlock.fallback}`);
});

test("r2ParquetSource uses tail-range suffix reads for large files and retries when footer exceeds initial suffix", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const fixture = buildParquetFixture();
  const large = padParquetFile(fixture, 16 * 1024);

  // Single suffix read covers the entire footer.
  const { bucket: b1, getCalls: c1 } = fakeR2({ "big.parquet": large });
  const s1 = r2ParquetSource(b1, { maxFullBytes: 4096, initialSuffixBytes: 2048 });
  const tail1 = await s1.readFile("big.parquet");
  assert.ok(tail1);
  assert.deepEqual(c1, [{ key: "big.parquet", range: { suffix: 2048 } }]);
  const insp1 = mods.parquetEngine.inspectBytes(tail1);
  assert.equal(insp1.ok, true);
  if (insp1.ok) {
    assert.equal(insp1.meta.fullFile, false);
    assert.equal(insp1.meta.numRows, 3);
    assert.equal(insp1.meta.leafColumns, 3);
  }

  // Two-step suffix retry when initialSuffixBytes is smaller than footerLen.
  const { bucket: b2, getCalls: c2 } = fakeR2({ "big.parquet": large });
  const s2 = r2ParquetSource(b2, { maxFullBytes: 4096, initialSuffixBytes: 32 });
  const tail2 = await s2.readFile("big.parquet");
  assert.ok(tail2);
  assert.equal(c2.length, 2);
  assert.deepEqual(c2[0], { key: "big.parquet", range: { suffix: 32 } });
  assert.ok((c2[1].range?.suffix ?? 0) > 32);
  const insp2 = mods.parquetEngine.inspectBytes(tail2);
  assert.equal(insp2.ok, true);
  if (insp2.ok) assert.equal(insp2.meta.numRows, 3);
});

test("r2ParquetSource enforces prefix scoping and rejects traversal, subdirectories, and non-parquet keys", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const pq = buildParquetFixture();
  const { bucket, getCalls } = fakeR2({
    "data/good.parquet": pq,
    "data/nested/sub.parquet": pq,
    "data/notes.txt": new TextEncoder().encode("nope"),
    "other/secret.parquet": pq,
  });
  const source = r2ParquetSource(bucket, { prefix: "data/" });
  const { files } = await source.listFiles() as ParquetListing;
  assert.deepEqual(files.map((f) => f.name), ["good.parquet"]);

  assert.equal(await source.readFile("../other/secret.parquet"), undefined);
  assert.equal(await source.readFile("nested/sub.parquet"), undefined);
  assert.equal(await source.readFile("notes.txt"), undefined);
  assert.equal(getCalls.length, 0);
});

function parquetWorkspace(parquetWasm: WebAssembly.Module, entries: Record<string, Uint8Array>) {
  const source = r2ParquetSource(fakeR2(entries).bucket);
  return workspace("R2 Parquet", composePlugins([parquetPlugin({ wasm: parquetWasm, source })]).packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);
}

test("files in subfolders and other formats don't hide the Parquet files beside them", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const one = new Uint8Array(1);
  const entries: Record<string, Uint8Array> = { "plain.parquet": buildParquetFixture() };
  for (let i = 0; i < 120; i++) entries[`2026/part-${i}.parquet`] = one;
  for (let i = 0; i < 1200; i++) entries[`log-${i}.txt`] = one;
  const ws = parquetWorkspace(mods.parquetWasm, entries);
  assert.equal((await openView(ws, "packs parquet")).view?.summary, "1 files");
  assert.match((await openView(ws, "packs parquet file plain.parquet")).view?.summary ?? "", /^3 rows/);
});

test("a listing that stops early says so, and a file past its end still opens by name", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const pq = buildParquetFixture();
  const entries: Record<string, Uint8Array> = {};
  for (let i = 0; i < 100; i++) entries[`f${String(i).padStart(3, "0")}.parquet`] = pq;
  const exact = await openView(parquetWorkspace(mods.parquetWasm, entries), "packs parquet");
  assert.equal(exact.view?.summary, "100 files");
  entries["f100.parquet"] = pq;
  const ws = parquetWorkspace(mods.parquetWasm, entries);
  const list = await openView(ws, "packs parquet");
  assert.equal(list.view?.summary, "100+ files");
  assert.ok(list.view?.blocks?.some((b) => b.kind === "properties" && b.title === "More files"));
  assert.match((await openView(ws, "packs parquet file f100.parquet")).view?.summary ?? "", /^3 rows/);
  assert.equal((await openView(ws, "packs parquet file f101.parquet")).view?.summary, "File not found");
});

test("control and text-direction characters in the metadata don't blank the page", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const ws = parquetWorkspace(mods.parquetWasm, { "odd.parquet": buildParquetFixture({ kvValue: "a\u202eb\u0085c" }) });
  const opened = await openView(ws, "packs parquet file odd.parquet");
  assert.equal(opened.problem, undefined);
  const schema = opened.view?.blocks?.find((b) => b.kind === "surface" && b.id === "parquet-schema");
  assert.ok(schema && schema.kind === "surface" && schema.fallback.includes("a b c"));
});

test("dirParquetSource skips symlinks/non-parquet files and tail-reads large files", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const dir = mkdtempSync(join(tmpdir(), "dovre-pq-"));
  try {
    const small = buildParquetFixture();
    const large = padParquetFile(small, 16 * 1024);
    writeFileSync(join(dir, "small.parquet"), small);
    writeFileSync(join(dir, "large.parquet"), large);
    writeFileSync(join(dir, "ignore.txt"), "hello");
    symlinkSync(join(dir, "small.parquet"), join(dir, "link.parquet"));

    const source = dirParquetSource(dir, { maxFullBytes: 4096, initialSuffixBytes: 2048 });
    const listed = await source.listFiles() as ParquetListing;
    assert.deepEqual(listed.files.map((f) => f.name), ["large.parquet", "small.parquet"]);
    assert.equal(listed.more, false);
    const capped = await dirParquetSource(dir, { maxFiles: 1 }).listFiles() as ParquetListing;
    assert.deepEqual([capped.files.map((f) => f.name), capped.more], [["large.parquet"], true]);
    assert.equal(await source.readFile("link.parquet"), undefined);
    assert.equal(await source.readFile("../escape.parquet"), undefined);

    const smallBytes = await source.readFile("small.parquet");
    assert.ok(smallBytes);
    const inspSmall = mods.parquetEngine.inspectBytes(smallBytes);
    assert.equal(inspSmall.ok, true);
    if (inspSmall.ok) assert.equal(inspSmall.meta.fullFile, true);

    const largeTail = await source.readFile("large.parquet");
    assert.ok(largeTail && largeTail.byteLength === 2048);
    const inspLarge = mods.parquetEngine.inspectBytes(largeTail);
    assert.equal(inspLarge.ok, true);
    if (inspLarge.ok) {
      assert.equal(inspLarge.meta.fullFile, false);
      assert.equal(inspLarge.meta.numRows, 3);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createHostedWorker wires PARQUET_BUCKET only when parquetWasm is given", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const pq = buildParquetFixture({ names: ["=SUM(A1)", "beta"] });
  const { bucket } = fakeR2({ "exports/events_2026.parquet": pq });
  const db = openDb({ path: ":memory:" });
  const aud = "pq-aud";
  const { jwksFetch, sign } = await makeJwtSigner("pq1", "https://team.cloudflareaccess.com", aud);
  const headers = { "cf-access-jwt-assertion": await sign({ email: "alice@example.com" }) };
  const env: HostedBindings = {
    DB: db.DB,
    PARQUET_BUCKET: bucket,
    PARQUET_PREFIX: "exports/",
    CF_ACCESS_TEAM: "team",
    CF_ACCESS_AUD: aud,
    ALLOWED_EMAILS: "alice@example.com",
    CANARY_REPOS: "owner/app",
    REPO_OWNERS: "owner",
  };
  const base = "https://dovre.example.com";

  const on = createHostedWorker({
    wasm: mods.resolveWasm,
    parquetWasm: mods.parquetWasm,
    tableWasm: mods.tableWasm,
    authOverrides: { fetchFn: jwksFetch },
  });
  const listRes = await on.fetch(new Request(`${base}/?q=packs+parquet`, { headers }), env);
  assert.equal(listRes.status, 200);
  assert.ok((await listRes.text()).includes("events_2026.parquet"));

  const fileRes = await on.fetch(new Request(`${base}/?q=packs+parquet+file+events_2026.parquet`, { headers }), env);
  assert.equal(fileRes.status, 200);
  const html = await fileRes.text();
  assert.ok(html.includes('data-surface-ssr="true"'));
  assert.ok(html.includes("cx-pq-schema"));
  assert.ok(html.includes("Safe CSV"));
  assert.ok(html.includes("&#39;=SUM(A1)") || html.includes("'=SUM(A1)"));

  const off = createHostedWorker({ wasm: mods.resolveWasm, authOverrides: { fetchFn: jwksFetch } });
  const offRes = await off.fetch(new Request(`${base}/?q=packs+parquet`, { headers }), env);
  assert.equal(offRes.status, 400);
});

test("R2 read failure logs via console.error and renders visible fallback on bare view", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const logged = t.mock.method(console, "error", () => {});
  const pq = buildParquetFixture();
  const bucket: R2Bucket = {
    async list() {
      return { objects: [{ key: "broken.parquet", size: pq.byteLength }] };
    },
    async get() {
      throw new Error("R2 transient failure");
    },
  };
  const composed = composePlugins([
    parquetPlugin({ wasm: mods.parquetWasm, source: r2ParquetSource(bucket), tableWasm: mods.tableWasm }),
  ]);
  const ws = workspace("R2 Fault", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);

  const opened = await openView(ws, "packs parquet file broken.parquet");
  assert.equal(logged.mock.callCount(), 1);
  assert.equal(opened.problem, "The latest details couldn't be read.");
  assert.ok(opened.view?.blocks?.some((b) => b.kind === "properties" && b.title === "Not up to date"));
});

test("localLive connects parquetPlugin over DOVRE_PARQUET_DIR / parquetDir", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const dir = mkdtempSync(join(tmpdir(), "dovre-live-pq-"));
  const small = buildParquetFixture();
  writeFileSync(join(dir, "small.parquet"), small);
  const live = await localLive(false, resolver(mods.resolveWasm), undefined, {
    parquetWasm: mods.parquetWasm,
    tableWasm: mods.tableWasm,
    parquetDir: dir,
  });
  try {
    const views = live.host.current();
    assert.ok(views.has("packs parquet"));
    const list = await openView(views, "packs parquet");
    assert.ok(list.view?.blocks?.some((b) => b.kind === "table" && b.rows.some((r) => r.command === "packs parquet file small.parquet")));
    const detail = await openView(views, "packs parquet file small.parquet");
    assert.ok(detail.view?.blocks?.some((b) => b.kind === "surface" && b.mount === "parquet"));
    assert.ok(detail.view?.blocks?.some((b) => b.kind === "surface" && b.id === "parquet-csv"));
  } finally {
    live.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
