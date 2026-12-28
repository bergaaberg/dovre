/**
 * The 2.0 pack SDK: what an instance's packs import from core, as `dovre/canary/sdk.ts`, and
 * nothing around it (docs/CANARY-SDK.md). Tests also have `dovre/canary/sdk-testing.ts`.
 */
export type { InstanceContext, InstancePack, InstancePackFactory } from "./instance.ts";
export type { ActionHandler, ActionInput, ActionResult } from "./actions.ts";
export * from "./blocks.ts";
export {
  createServiceClient,
  type ExecutionMode,
  hostedOnlyPack,
  redactSecret,
  resolvePackSettings,
  type ResolvedSettings,
  type RuntimeKind,
  type ServiceBinding,
  type ServiceClientOptions,
  type ServiceEnvelope,
  type SettingField,
  settingsFields,
} from "./hosted.ts";
export type { OperationSpec } from "./operations.ts";
export type { Entry, OpenedView, Pack, PackViewLoader, PackViewResolver, Row, View, ViewBadge } from "./pack.ts";
export type { ActivityItem, AgendaItem, AttentionItem, AttentionKind, PackContribution } from "./projections.ts";
export { safeOpsId, sanitizeOpsText } from "./text.ts";
/** Who is signed in, for a write that goes out in their name. */
export { type Actor, currentActor } from "../actor.ts";
