/**
 * Live Now, Today, and Needs projections derived from optional pack contributions (#645).
 */
export type {
  ActivityItem,
  AgendaItem,
  AttentionItem,
  AttentionKind,
  PackContribution,
  ProjectionOptions,
} from "./projections/types.ts";
export {
  classifyDueBucket,
  isSameLocalDay,
  isWithinRolling24h,
  localDayKey,
} from "./projections/calendar.ts";
export { projectHomeViews } from "./projections/project.ts";
