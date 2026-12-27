/** Node local directory adapter for parquetPlugin (#740): refuses symlinks and path traversal. */
import { lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import type { ParquetFileRef, ParquetListing, ParquetSource } from "./parquet.ts";
import { isValidParquetFileName, readParquetFooterLen } from "./parquet-sources.ts";

export type DirParquetSourceOptions = {
  maxFiles?: number;
  maxFullBytes?: number;
  initialSuffixBytes?: number;
  maxFooterBytes?: number;
};

const DEFAULT_MAX_FILES = 100;
const DEFAULT_MAX_FULL_BYTES = 512 * 1024;
const DEFAULT_INITIAL_SUFFIX_BYTES = 64 * 1024;
const DEFAULT_MAX_FOOTER_BYTES = 1024 * 1024;

async function readTail(filePath: string, fileSize: number, suffix: number): Promise<Uint8Array> {
  const len = Math.min(fileSize, suffix);
  const start = fileSize - len;
  const fh = await open(filePath, "r");
  try {
    const buf = new Uint8Array(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    return bytesRead === len ? buf : buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export function dirParquetSource(dir: string, opts: DirParquetSourceOptions = {}): ParquetSource {
  const maxFiles = Math.max(1, Math.min(500, Math.floor(opts.maxFiles ?? DEFAULT_MAX_FILES)));
  const maxFullBytes = Math.max(1, Math.floor(opts.maxFullBytes ?? DEFAULT_MAX_FULL_BYTES));
  const initialSuffixBytes = Math.max(8, Math.floor(opts.initialSuffixBytes ?? DEFAULT_INITIAL_SUFFIX_BYTES));
  const maxFooterBytes = Math.max(8, Math.floor(opts.maxFooterBytes ?? DEFAULT_MAX_FOOTER_BYTES));

  return {
    async listFiles(): Promise<ParquetListing> {
      let root: string;
      try {
        root = await realpath(dir);
      } catch {
        return { files: [], more: false };
      }
      const entries = await readdir(root);
      const out: ParquetFileRef[] = [];
      for (const name of entries.sort()) {
        if (!isValidParquetFileName(name)) continue;
        try {
          const full = join(root, name);
          const st = await lstat(full);
          if (st.isSymbolicLink() || !st.isFile()) continue;
          const resolved = await realpath(full);
          if (!resolved.startsWith(root + sep)) continue;
          if (out.length === maxFiles) return { files: out, more: true };
          out.push({ name, bytes: st.size });
        } catch {
          continue;
        }
      }
      return { files: out, more: false };
    },

    async readFile(name: string): Promise<Uint8Array | undefined> {
      if (!isValidParquetFileName(name)) return undefined;
      try {
        const root = await realpath(dir);
        const full = join(root, name);
        const st = await lstat(full);
        if (st.isSymbolicLink() || !st.isFile()) return undefined;
        const resolved = await realpath(full);
        if (!resolved.startsWith(root + sep)) return undefined;

        if (st.size <= maxFullBytes) {
          return new Uint8Array(await readFile(resolved));
        }

        const tail = await readTail(resolved, st.size, initialSuffixBytes);
        const footerLen = readParquetFooterLen(tail);
        if (footerLen === undefined || footerLen === 0 || footerLen <= tail.byteLength - 8) {
          return tail;
        }
        if (footerLen <= maxFooterBytes && st.size >= 8 && footerLen <= st.size - 8) {
          return readTail(resolved, st.size, footerLen + 8);
        }
        return tail;
      } catch {
        return undefined;
      }
    },
  };
}
