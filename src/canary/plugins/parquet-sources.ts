/** Worker-pure Cloudflare R2 adapter for parquetPlugin (#740): zero node:* imports. */
import type { ParquetFileRef, ParquetListing, ParquetSource } from "./parquet.ts";

export type R2Object = { key: string; size: number; uploaded?: Date };
export type R2ObjectBody = { arrayBuffer(): Promise<ArrayBuffer>; size: number };
export type R2Bucket = {
  list(opts?: { prefix?: string; limit?: number; delimiter?: string; cursor?: string }): Promise<{
    objects: R2Object[];
    truncated?: boolean;
    cursor?: string;
  }>;
  get(
    key: string,
    opts?: { range?: { suffix?: number; offset?: number; length?: number } },
  ): Promise<R2ObjectBody | null>;
};

export type R2ParquetSourceOptions = {
  prefix?: string;
  maxFiles?: number;
  maxFullBytes?: number;
  initialSuffixBytes?: number;
  maxFooterBytes?: number;
};

const PARQUET_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DEFAULT_MAX_FILES = 100;
/** R2 gives at most 1000 keys a page. Stop after this many pages, and say there may be more. */
const MAX_LIST_PAGES = 10;
const DEFAULT_MAX_FULL_BYTES = 512 * 1024;
const DEFAULT_INITIAL_SUFFIX_BYTES = 64 * 1024;
const DEFAULT_MAX_FOOTER_BYTES = 1024 * 1024;

export function isValidParquetFileName(name: string): boolean {
  return (
    PARQUET_NAME_RE.test(name) &&
    !name.includes("..") &&
    name.toLowerCase().endsWith(".parquet")
  );
}

function normalizePrefix(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim().replace(/^\/+/, "");
  if (!trimmed) return "";
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function hasTrailingPar1(bytes: Uint8Array): boolean {
  const len = bytes.byteLength;
  return (
    len >= 8 &&
    bytes[len - 4] === 0x50 &&
    bytes[len - 3] === 0x41 &&
    bytes[len - 2] === 0x52 &&
    bytes[len - 1] === 0x31
  );
}

export function readParquetFooterLen(tail: Uint8Array): number | undefined {
  if (!hasTrailingPar1(tail)) return undefined;
  const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  return dv.getUint32(tail.byteLength - 8, true);
}

export function r2ParquetSource(bucket: R2Bucket, opts: R2ParquetSourceOptions = {}): ParquetSource {
  const prefix = normalizePrefix(opts.prefix);
  const maxFiles = Math.max(1, Math.min(500, Math.floor(opts.maxFiles ?? DEFAULT_MAX_FILES)));
  const maxFullBytes = Math.max(1, Math.floor(opts.maxFullBytes ?? DEFAULT_MAX_FULL_BYTES));
  const initialSuffixBytes = Math.max(8, Math.floor(opts.initialSuffixBytes ?? DEFAULT_INITIAL_SUFFIX_BYTES));
  const maxFooterBytes = Math.max(8, Math.floor(opts.maxFooterBytes ?? DEFAULT_MAX_FOOTER_BYTES));

  return {
    async listFiles(): Promise<ParquetListing> {
      const files: ParquetFileRef[] = [];
      const listing = (more: boolean): ParquetListing => ({
        files: files.sort((a, b) => a.name.localeCompare(b.name)),
        more,
      });
      let cursor: string | undefined;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        // The delimiter folds each subfolder into one entry, so its files don't fill the page.
        const listed = await bucket.list({
          ...(prefix ? { prefix } : {}),
          delimiter: "/",
          ...(cursor ? { cursor } : {}),
        });
        for (const obj of listed.objects) {
          if (!obj.key.startsWith(prefix)) continue;
          const name = obj.key.slice(prefix.length);
          if (!isValidParquetFileName(name)) continue;
          if (files.length === maxFiles) return listing(true);
          files.push({
            name,
            bytes: obj.size,
            ...(obj.uploaded ? { note: obj.uploaded.toISOString().slice(0, 10) } : {}),
          });
        }
        if (!listed.truncated || !listed.cursor) return listing(false);
        cursor = listed.cursor;
      }
      return listing(true);
    },

    async readFile(name: string): Promise<Uint8Array | undefined> {
      if (!isValidParquetFileName(name)) return undefined;
      const key = `${prefix}${name}`;
      const listed = await bucket.list({ prefix: key, limit: 5 });
      const obj = (listed.objects ?? []).find((o) => o.key === key);
      if (!obj || obj.size < 0) return undefined;

      if (obj.size <= maxFullBytes) {
        const body = await bucket.get(key);
        return body ? new Uint8Array(await body.arrayBuffer()) : undefined;
      }

      const suffix = Math.min(obj.size, initialSuffixBytes);
      const tailBody = await bucket.get(key, { range: { suffix } });
      if (!tailBody) return undefined;
      const tail = new Uint8Array(await tailBody.arrayBuffer());
      const footerLen = readParquetFooterLen(tail);
      if (footerLen === undefined || footerLen === 0 || footerLen <= tail.byteLength - 8) {
        return tail;
      }
      if (footerLen <= maxFooterBytes && obj.size >= 8 && footerLen <= obj.size - 8) {
        const exactBody = await bucket.get(key, { range: { suffix: footerLen + 8 } });
        return exactBody ? new Uint8Array(await exactBody.arrayBuffer()) : undefined;
      }
      return tail;
    },
  };
}
