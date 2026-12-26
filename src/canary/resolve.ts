/** Workers receive a precompiled module. Only route schemas cross the Wasm boundary. */
export function resolver(module: WebAssembly.Module) {
  const wasm = new WebAssembly.Instance(module).exports as {
    memory: WebAssembly.Memory;
    buffer(): number;
    lookup(len: number): number;
  };
  return (commands: string[], input: string) => {
    if (input.length > 256 || /[\r\n]/.test(input)) return undefined;
    const bytes = new TextEncoder().encode([input, ...commands].join("\n"));
    if (bytes.length > 8192) throw new RangeError("Canary command catalog too large");
    new Uint8Array(wasm.memory.buffer, wasm.buffer(), bytes.length).set(bytes);
    const route = commands[wasm.lookup(bytes.length) - 1];
    if (!route?.endsWith(">")) return route;
    // Both typed arguments are trailing ASCII tokens, as checked by Rust.
    const value = input.split(/[ \t\f]+/).filter(Boolean).at(-1)!;
    return route.slice(0, route.lastIndexOf(" ") + 1) + value;
  };
}
