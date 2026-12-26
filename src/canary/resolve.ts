/** Workers receive a precompiled module. The command list is private to this fixture snapshot. */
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
    return commands[wasm.lookup(bytes.length) - 1];
  };
}
