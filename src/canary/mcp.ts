/**
 * Barrel export for the canary MCP & cross-pack search bridge (#685).
 */
export type { McpResult, McpTool, WorkspaceSearchHit } from "./mcp/types.ts";
export { searchWorkspace, searchWorkspace as searchCanaryWorkspace } from "./mcp/search.ts";
export { callMcpTool, listMcpTools, listMcpTools as listCanaryMcpTools, toolNameForOp } from "./mcp/bridge.ts";
