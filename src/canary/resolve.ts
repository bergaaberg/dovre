/** Workers receive a precompiled module. Only operation schemas cross the Wasm boundary. */
import {
  type OperationSpec,
  type ResolveErrorCode,
  type ResolveResult,
  operationsFromRoutes,
  serializeOperations,
} from "./operations.ts";

export type CommandEngine = {
  /** Backward-compatible callable signature returning the canonical command string. */
  (routes: string[], input: string): string | undefined;
  resolve(ops: readonly OperationSpec[], input: string): ResolveResult;
  complete(ops: readonly OperationSpec[], prefix: string): string[];
};

const VALID_ERROR_CODES = new Set<string>([
  "empty",
  "too_long",
  "multiline",
  "unknown_command",
  "invalid_arg",
  "write_requires_confirm",
]);

function parseResolveOutput(raw: string, ops: readonly OperationSpec[]): ResolveResult {
  const parts = raw.split("\t");
  if (parts[0] === "OK" && parts.length >= 3) {
    const idx = Number(parts[1]);
    const op = ops[idx];
    const command = parts[2];
    if (!op || !command) {
      return { ok: false, code: "unknown_command", message: "Unknown command. Try dovre help." };
    }
    const args: Record<string, string> = {};
    for (const pair of parts.slice(3)) {
      const eq = pair.indexOf("=");
      if (eq > 0) args[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
    return { ok: true, op, command, args };
  }
  if (parts[0] === "ERR" && parts.length >= 3) {
    const code = VALID_ERROR_CODES.has(parts[1]) ? (parts[1] as ResolveErrorCode) : "unknown_command";
    return { ok: false, code, message: parts.slice(2).join("\t") };
  }
  return { ok: false, code: "unknown_command", message: "Unknown command. Try dovre help." };
}

function parseCompleteOutput(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split("\n")
    .filter((line) => line.startsWith("C\t"))
    .map((line) => line.slice(2));
}

export function resolver(module: WebAssembly.Module): CommandEngine {
  const wasm = new WebAssembly.Instance(module).exports as {
    memory: WebAssembly.Memory;
    buffer(): number;
    capacity(): number;
    exec(len: number): number;
  };
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const cap = wasm.capacity();

  function call(mode: "RESOLVE" | "COMPLETE", input: string, ops: readonly OperationSpec[]): string {
    const payload = `${mode}\n${input}\n${serializeOperations(ops)}`;
    const bytes = encoder.encode(payload);
    if (bytes.length > cap) throw new RangeError("Canary operation schema too large");
    new Uint8Array(wasm.memory.buffer, wasm.buffer(), bytes.length).set(bytes);
    const outLen = wasm.exec(bytes.length);
    return decoder.decode(new Uint8Array(wasm.memory.buffer, wasm.buffer(), outLen));
  }

  const resolve = (ops: readonly OperationSpec[], input: string): ResolveResult => {
    if (input.length > 256) {
      return { ok: false, code: "too_long", message: "Command is too long (max 256 bytes)." };
    }
    if (/[\r\n]/.test(input)) {
      return { ok: false, code: "multiline", message: "Commands must be a single line." };
    }
    return parseResolveOutput(call("RESOLVE", input, ops), ops);
  };

  const complete = (ops: readonly OperationSpec[], prefix: string): string[] => {
    if (prefix.length > 256 || /[\r\n]/.test(prefix)) return [];
    return parseCompleteOutput(call("COMPLETE", prefix, ops));
  };

  const engine = ((routes: string[], input: string): string | undefined => {
    const res = resolve(operationsFromRoutes(routes), input);
    return res.ok ? res.command : undefined;
  }) as CommandEngine;
  engine.resolve = resolve;
  engine.complete = complete;
  return engine;
}
