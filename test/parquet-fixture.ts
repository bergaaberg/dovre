/** Shared binary Parquet fixture builder (Thrift Compact FileMetaData + uncompressed PLAIN DATA_PAGEs). */
function writeVarint(buf: number[], n: number) {
  let v = BigInt(n);
  while (v >= 0x80n) {
    buf.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  buf.push(Number(v));
}

function writeZigzag(buf: number[], n: number) {
  const v = BigInt(n);
  writeVarint(buf, Number((v << 1n) ^ (v >> 63n)));
}

function writeField(buf: number[], state: { last: number }, fid: number, ft: number) {
  const d = fid - state.last;
  if (d >= 1 && d <= 15) buf.push((d << 4) | ft);
  else {
    buf.push(ft);
    writeZigzag(buf, fid);
  }
  state.last = fid;
}

function writeStr(buf: number[], s: string) {
  const bytes = new TextEncoder().encode(s);
  writeVarint(buf, bytes.length);
  for (const b of bytes) buf.push(b);
}

function writeList(buf: number[], size: number, et: number) {
  if (size < 15) buf.push((size << 4) | et);
  else {
    buf.push(0xf0 | et);
    writeVarint(buf, size);
  }
}

function u32le(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}

function i64le(n: number): number[] {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setBigInt64(0, BigInt(n), true);
  return [...new Uint8Array(dv.buffer)];
}

function dataPage(numValues: number, payload: number[]): number[] {
  const buf: number[] = [];
  const s = { last: 0 };
  writeField(buf, s, 1, 5); writeZigzag(buf, 0);
  writeField(buf, s, 2, 5); writeZigzag(buf, payload.length);
  writeField(buf, s, 3, 5); writeZigzag(buf, payload.length);
  writeField(buf, s, 5, 12);
  const d = { last: 0 };
  writeField(buf, d, 1, 5); writeZigzag(buf, numValues);
  writeField(buf, d, 2, 5); writeZigzag(buf, 0);
  writeField(buf, d, 3, 5); writeZigzag(buf, 3);
  writeField(buf, d, 4, 5); writeZigzag(buf, 3);
  buf.push(0, 0, ...payload);
  return buf;
}

export function buildParquetFixture(opts: { kvValue?: string; compressedName?: boolean; names?: [string, string] } = {}): Uint8Array {
  const kvValue = opts.kvValue ?? "dovre-fixture";
  const file: number[] = [0x50, 0x41, 0x52, 0x31];

  const idPage = dataPage(3, [...i64le(10), ...i64le(20), ...i64le(30)]);
  const idOff = file.length;
  file.push(...idPage);

  const nmPayload: number[] = [...u32le(2), (1 << 1) | 1, 0b0000_0101];
  for (const str of opts.names ?? ["alpha", "gamma"]) {
    const raw = new TextEncoder().encode(str);
    nmPayload.push(...u32le(raw.length), ...raw);
  }
  const nmPage = dataPage(3, nmPayload);
  const nmOff = file.length;
  file.push(...nmPage);

  const okPage = dataPage(3, [0b0000_0101]);
  const okOff = file.length;
  file.push(...okPage);

  const f: number[] = [];
  const s = { last: 0 };
  writeField(f, s, 1, 5); writeZigzag(f, 2);
  writeField(f, s, 2, 9); writeList(f, 4, 12);
  const r = { last: 0 };
  writeField(f, r, 4, 8); writeStr(f, "events");
  writeField(f, r, 5, 5); writeZigzag(f, 3);
  f.push(0);

  const c1 = { last: 0 };
  writeField(f, c1, 1, 5); writeZigzag(f, 2);
  writeField(f, c1, 3, 5); writeZigzag(f, 0);
  writeField(f, c1, 4, 8); writeStr(f, "id");
  f.push(0);

  const c2 = { last: 0 };
  writeField(f, c2, 1, 5); writeZigzag(f, 6);
  writeField(f, c2, 3, 5); writeZigzag(f, 1);
  writeField(f, c2, 4, 8); writeStr(f, "name");
  writeField(f, c2, 6, 5); writeZigzag(f, 0);
  f.push(0);

  const c3 = { last: 0 };
  writeField(f, c3, 1, 5); writeZigzag(f, 0);
  writeField(f, c3, 3, 5); writeZigzag(f, 0);
  writeField(f, c3, 4, 8); writeStr(f, "ok");
  f.push(0);

  writeField(f, s, 3, 6); writeZigzag(f, 3);
  writeField(f, s, 4, 9); writeList(f, 1, 12);
  const rg = { last: 0 };
  writeField(f, rg, 1, 9); writeList(f, 3, 12);
  for (const [name, pt, codec, sz, off, nulls] of [
    ["id", 2, 0, idPage.length, idOff, 0],
    ["name", 6, opts.compressedName ? 1 : 0, nmPage.length, nmOff, 1],
    ["ok", 0, 0, okPage.length, okOff, 0],
  ] as const) {
    const ch = { last: 0 };
    writeField(f, ch, 2, 6); writeZigzag(f, off);
    writeField(f, ch, 3, 12);
    const m = { last: 0 };
    writeField(f, m, 1, 5); writeZigzag(f, pt);
    writeField(f, m, 3, 9); writeList(f, 1, 8); writeStr(f, name);
    writeField(f, m, 4, 5); writeZigzag(f, codec);
    writeField(f, m, 5, 6); writeZigzag(f, 3);
    writeField(f, m, 6, 6); writeZigzag(f, sz);
    writeField(f, m, 7, 6); writeZigzag(f, sz);
    writeField(f, m, 9, 6); writeZigzag(f, off);
    writeField(f, m, 12, 12);
    const st = { last: 0 };
    writeField(f, st, 3, 6); writeZigzag(f, nulls);
    f.push(0, 0, 0);
  }
  writeField(f, rg, 2, 6); writeZigzag(f, idPage.length + nmPage.length + okPage.length);
  writeField(f, rg, 3, 6); writeZigzag(f, 3);
  f.push(0);

  writeField(f, s, 5, 9); writeList(f, 1, 12);
  const kv = { last: 0 };
  writeField(f, kv, 1, 8); writeStr(f, "source");
  writeField(f, kv, 2, 8); writeStr(f, kvValue);
  f.push(0);
  writeField(f, s, 6, 8); writeStr(f, "dovre-parquet-test");
  f.push(0);

  file.push(...f, ...u32le(f.length), 0x50, 0x41, 0x52, 0x31);
  return new Uint8Array(file);
}
