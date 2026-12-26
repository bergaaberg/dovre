/**
 * Single serializable operation schema for the canary command engine (#642).
 *
 * Rust (`resolve.rs`) consumes this schema for parsing, typed validation,
 * canonical command formatting, and Tab completion. The host uses the same
 * descriptors to generate help, completion seeds, and fallback routes.
 * Record IDs are never embedded in the operation schema.
 */
export type {
  HomeViewSummary,
  OperationSpec,
  PackSummary,
  ParamKind,
  ParamSpec,
  ResolveErr,
  ResolveErrorCode,
  ResolveOk,
  ResolveResult,
} from "./operations/types.ts";
export {
  buildOperations,
  operationsFromRoutes,
  routesFromOperations,
  serializeOperations,
  validateOperations,
} from "./operations/schema.ts";
export {
  completeFallback,
  completionSeed,
  formatOperationUsage,
  helpSections,
  parseCanonicalList,
} from "./operations/help.ts";
