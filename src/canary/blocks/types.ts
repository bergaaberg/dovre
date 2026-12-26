export type Tone = "neutral" | "ok" | "warn" | "bad" | "accent";

export type FieldValue = {
  label: string;
  value: string;
  tone?: Tone;
  command?: string;
  mono?: boolean;
};

export type ActionOption = { value: string; label: string };

export type ActionField = {
  name: string;
  label: string;
  kind: "select" | "text" | "checkbox";
  options?: ActionOption[];
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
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

export type LeafBlock =
  | MetricsBlock
  | BarBlock
  | TableBlock
  | PropertiesBlock
  | ColumnsBlock;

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
  maxTableColumns: 10,
  maxTableRows: 200,
  maxProperties: 32,
  maxColumns: 8,
  maxColumnItems: 200,
  maxMetaItems: 6,
  maxActions: 8,
  maxActionFields: 8,
  maxActionOptions: 20,
  maxLabel: 120,
  maxText: 500,
  maxQuestion: 300,
  maxCommand: 250,
} as const;

export type BlockValidationOptions = {
  knownCommands?: ReadonlySet<string>;
  isValidCommand?: (cmd: string) => boolean;
};

export type BlockSection = {
  title: string;
  rows: { title: string; note: string; command?: string }[];
};
