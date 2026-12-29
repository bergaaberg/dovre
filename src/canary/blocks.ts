/**
 * Private composable view, record-field, and 1C typed action contract for the canary.
 *
 * Pure, JSON-serializable data only: no HTML, no scripts, no inline styles, and no
 * production PACK_API changes. Renderers project these blocks into Workspace,
 * compact phone views, Terminal, CLI, and JSON.
 */
export { BLOCK_LIMITS } from "./blocks/types.ts";
export type {
  ActionDescriptor,
  ActionField,
  ActionOption,
  BarBlock,
  BarSegment,
  Block,
  BlockSection,
  BlockValidationOptions,
  BulkActionSpec,
  ChartBlock,
  ChartSeries,
  ChartVariant,
  ColumnCard,
  ColumnGroup,
  ColumnsBlock,
  FieldValue,
  LeafBlock,
  MetricItem,
  MetricsBlock,
  PackPage,
  PropertiesBlock,
  SectionBlock,
  StreamBlock,
  StreamEntry,
  StreamRole,
  StreamStatus,
  SurfaceBlock,
  SurfaceMount,
  SurfacePropValue,
  TabItem,
  TableBlock,
  TableColumn,
  TableRow,
  TabsBlock,
  Tone,
} from "./blocks/types.ts";
export { validateActions, validateFields } from "./blocks/validate-actions.ts";
export { firstOf, firstRows } from "./blocks/first.ts";
export { validateBlocks } from "./blocks/validate.ts";
export { blocksToSections, blocksToText } from "./blocks/project.ts";
export { composableFixtures } from "./blocks/fixtures.ts";
