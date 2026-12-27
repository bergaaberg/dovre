/**
 * Barrel export for the canary MCP & cross-pack search bridge (#685).
 */
export type { CanaryMcpResult, CanaryMcpTool, CanarySearchHit } from "./mcp/types.ts";
export { searchCanaryWorkspace } from "./mcp/search.ts";
export { callCanaryMcpTool, listCanaryMcpTools, toolNameForOp } from "./mcp/bridge.ts";
