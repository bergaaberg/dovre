export type Tone = "neutral" | "ok" | "warn" | "bad" | "accent";

export type FieldValue = {
  label: string;
  value: string;
  tone?: Tone;
  command?: string;
  /** Somewhere outside Dovre, over https. It opens in a tab of its own. Not together with `command`. */
  url?: string;
  mono?: boolean;
};

export type ActionOption = { value: string; label: string };

export type ActionFieldAssist = { pack: string; action: string; format?: boolean };

export type ActionField = {
  name: string;
  label: string;
  kind: "select" | "text" | "textarea" | "checkbox";
  options?: ActionOption[];
  /** Longest a text (500 at most) or a textarea takes; 500 characters otherwise. */
  maxLength?: number;
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
  /** Optional read-only pack-owned live completion hook (GET /api/assist). */
  assist?: ActionFieldAssist;
};

export type BulkActionSpec = {
  paramName: string;
  maxItems?: number;
  itemLabel?: string;
};

/**
 * 1C typed action descriptor: pairs a view or record with a confirmed write
 * operation (`mutates: true` in the command schema). Never renders raw forms or
 * executes on GET — the host renders a confirmation card and posts to `/act`.
 */
export type ActionDescriptor = {
  id: string;
  op: string;
  label: string;
  question: string;
  writeKind: string;
  version: string;
  tone?: Tone;
  fields?: ActionField[];
  bulk?: BulkActionSpec;
  /** What the write acts on, for its handler. Taken from the view on the server, never from the form. */
  target?: Record<string, string>;
};

export type MetricItem = {
  label: string;
  value: string;
  note?: string;
  tone?: Tone;
  command?: string;
};

export type MetricsBlock = {
  kind: "metrics";
  title?: string;
  items: MetricItem[];
};

export type BarSegment = {
  label: string;
  value: number;
  tone?: Tone;
  command?: string;
};

export type BarBlock = {
  kind: "bar";
  title?: string;
  segments: BarSegment[];
};

export type TableColumn = {
  key: string;
  label: string;
  align?: "left" | "right";
  priority?: "primary" | "secondary";
};

export type TableRow = {
  id: string;
  command?: string;
  cells: Record<string, string>;
  tones?: Record<string, Tone>;
  summary?: string;
};

export type TableBlock = {
  kind: "table";
  title?: string;
  columns: TableColumn[];
  rows: TableRow[];
  empty?: string;
};

export type PropertiesBlock = {
  kind: "properties";
  title?: string;
  fields: FieldValue[];
};

export type ColumnCard = {
  id: string;
  title: string;
  note?: string;
  tone?: Tone;
  command?: string;
  meta?: string[];
};

export type ColumnGroup = {
  title: string;
  items: ColumnCard[];
  empty?: string;
};

export type ColumnsBlock = {
  kind: "columns";
  title?: string;
  columns: ColumnGroup[];
};

export type ChartVariant = "sparkline" | "columns" | "stacked";

export type ChartSeries = {
  label: string;
  values: number[];
  tone?: Tone;
};

export type ChartBlock = {
  kind: "chart";
  variant: ChartVariant;
  title?: string;
  labels: string[];
  series: ChartSeries[];
  unit?: string;
};

export type StreamRole = "user" | "assistant" | "tool" | "status";
export type StreamStatus = "live" | "idle" | "ended" | "unknown";

export type StreamEntry = {
  id: string;
  role: StreamRole;
  label?: string;
  text: string;
  timestamp?: string;
  tone?: Tone;
};

export type StreamBlock = {
  kind: "stream";
  id: string;
  title?: string;
  status?: StreamStatus;
  /** `thread` is letters between people: no status, and longer texts. */
  variant?: "thread";
  entries: StreamEntry[];
  empty?: string;
};

export type TabItem = {
  label: string;
  command: string;
  count?: number;
  active?: boolean;
  tone?: Tone;
};

export type TabsBlock = {
  kind: "tabs";
  title?: string;
  items: TabItem[];
};

export type BuiltinSurfaceMount = "diff" | "terminal" | "sql" | "markdown";
export type SurfaceMount = BuiltinSurfaceMount | (string & {});
export type SurfacePropValue = string | number | boolean;

/** Host-owned declarative mount point for interactive pack surfaces with deterministic text fallback. */
export type SurfaceBlock = {
  kind: "surface";
  id: string;
  mount: SurfaceMount;
  title?: string;
  fallback: string;
  props?: Record<string, SurfacePropValue>;
};

export type LeafBlock =
  | MetricsBlock
  | BarBlock
  | ChartBlock
  | TableBlock
  | PropertiesBlock
  | ColumnsBlock
  | StreamBlock
  | TabsBlock
  | SurfaceBlock;

export type SectionBlock = {
  kind: "section";
  title: string;
  note?: string;
  blocks: LeafBlock[];
};

export type Block = LeafBlock | SectionBlock;

export type PackPage = {
  blocks: Block[];
  actions?: ActionDescriptor[];
};

export const BLOCK_LIMITS = {
  maxBlocks: 24,
  maxSectionBlocks: 8,
  maxMetrics: 12,
  maxBarSegments: 8,
  maxChartPoints: 60,
  maxChartSeries: 6,
  maxStreamEntries: 100,
  maxStreamText: 2000,
  maxThreadText: 20_000,
  maxTextarea: 20_000,
  maxTabs: 12,
  maxSurfaceFallback: 16_000,
  maxSurfaceProps: 16,
  maxSurfacePropValue: 1000,
  maxBulkItems: 50,
  maxTableColumns: 10,
  maxTableRows: 200,
  maxProperties: 32,
  maxColumns: 8,
  maxColumnItems: 200,
  maxMetaItems: 6,
  maxActions: 8,
  maxActionFields: 24,
  maxActionOptions: 20,
  maxLabel: 120,
  maxText: 500,
  maxQuestion: 300,
  maxCommand: 250,
} as const;

export type BlockValidationOptions = {
  knownCommands?: ReadonlySet<string>;
  isValidCommand?: (cmd: string) => boolean;
  extraSurfaceMounts?: ReadonlySet<string>;
};

export type BlockSection = {
  title: string;
  rows: { title: string; note: string; command?: string }[];
};
