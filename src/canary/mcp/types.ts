/**
 * Types for the canary MCP & cross-pack search bridge (#685).
 */
export type CanaryMcpTool = {
  name: string;
  description: string;
  readOnly: true;
  inputSchema: {
    type: "object";
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
};

export type CanaryMcpResult =
  | { ok: true; text: string; data: unknown }
  | { ok: false; code: string; message: string };

export type CanarySearchHit = {
  pack?: string;
  command: string;
  title: string;
  snippet: string;
  score: number;
};
