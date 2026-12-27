export type ParamKind = "id" | "int" | "enum" | "token" | "address";

export type ParamSpec = {
  name: string;
  kind: ParamKind;
  /** When set, passed as `--flag <value>` instead of positionally. */
  flag?: string;
  optional?: boolean;
  min?: number;
  max?: number;
  values?: string[];
  help: string;
};

export type OperationSpec = {
  id: string;
  /** Canonical command words (no leading `dovre`, no argument placeholders). */
  command: string;
  title: string;
  summary: string;
  pack?: string;
  /** 1C write marker: never executed on GET/Terminal read. */
  mutates?: boolean;
  params?: ParamSpec[];
};

export type ResolveErrorCode =
  | "empty"
  | "too_long"
  | "multiline"
  | "unknown_command"
  | "invalid_arg"
  | "write_requires_confirm";

export type ResolveOk = {
  ok: true;
  op: OperationSpec;
  command: string;
  args: Record<string, string>;
};

export type ResolveErr = {
  ok: false;
  code: ResolveErrorCode;
  message: string;
};

export type ResolveResult = ResolveOk | ResolveErr;

export type PackSummary = { id: string; name: string; about: string };
export type HomeViewSummary = { command: string; title: string; summary: string };
