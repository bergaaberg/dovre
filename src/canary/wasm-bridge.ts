/**
 * Reusable growable WebAssembly attachment bridge (#723).
 *
 * Any canary pack can ship its own independently compiled `.wasm` module
 * (zero-crate `rustc` or Cargo) implementing `max_capacity`, `input_buf`,
 * `run`, and `output_ptr` without touching core `resolve.wasm`.
 */

export type WasmBridge = {
  call(payload: string): string;
  callLegacy(payload: string): string;
  maxCapacity: number;
  legacyCapacity: number;
  dynamic: boolean;
};

type BridgeExports = {
  memory: WebAssembly.Memory;
  buffer?: () => number;
  capacity?: () => number;
  exec?: (len: number) => number;
  max_capacity?: () => number;
  input_buf?: (len: number) => number;
  run?: (len: number) => number;
  output_ptr?: () => number;
};

export function createWasmBridge(module: WebAssembly.Module): WasmBridge {
  const start = () => new WebAssembly.Instance(module).exports as BridgeExports;
  let wasm = start();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const legacyCapacity = typeof wasm.capacity === "function" ? wasm.capacity() : 0;
  const dynamic =
    typeof wasm.input_buf === "function" &&
    typeof wasm.run === "function" &&
    typeof wasm.output_ptr === "function";
  const maxCapacity =
    typeof wasm.max_capacity === "function"
      ? wasm.max_capacity()
      : legacyCapacity;

  const callLegacy = (payload: string): string => {
    if (typeof wasm.buffer !== "function" || typeof wasm.exec !== "function") {
      throw new TypeError("Wasm module does not export legacy buffer/exec ABI");
    }
    const bytes = encoder.encode(payload);
    if (bytes.length > legacyCapacity) throw new RangeError("Wasm legacy payload too large");
    new Uint8Array(wasm.memory.buffer, wasm.buffer(), bytes.length).set(bytes);
    const outLen = wasm.exec(bytes.length);
    return decoder.decode(new Uint8Array(wasm.memory.buffer, wasm.buffer(), outLen));
  };

  const call = (payload: string): string => {
    if (!dynamic) return callLegacy(payload);
    const bytes = encoder.encode(payload);
    if (bytes.length > maxCapacity) throw new RangeError("Wasm attachment payload too large");
    const inPtr = wasm.input_buf!(bytes.length);
    if (inPtr === 0 && bytes.length > 0) throw new RangeError("Wasm attachment payload rejected");
    // Re-read wasm.memory.buffer after input_buf() and run() in case memory grew.
    new Uint8Array(wasm.memory.buffer, inPtr, bytes.length).set(bytes);
    let outLen: number;
    try {
      outLen = wasm.run!(bytes.length);
    } catch (err) {
      // A crash leaves the instance's buffers locked, so every later call would crash too. Start afresh.
      wasm = start();
      throw err;
    }
    if (outLen === 0) return "";
    const outPtr = wasm.output_ptr!();
    return decoder.decode(new Uint8Array(wasm.memory.buffer, outPtr, outLen));
  };

  return { call, callLegacy, maxCapacity, legacyCapacity, dynamic };
}
