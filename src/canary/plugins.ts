/**
 * Dovre 2.0 Plugin barrel (#725): standalone Wasm surface & data plugins.
 * Use `defaultSurfacePlugins({ markdown, diff, logs })` to attach the standard kit in one call.
 */
import { type Plugin, type PluginContext, composePlugins } from "./plugin.ts";
import { dbPlugin } from "./plugins/db.ts";
import { diffPlugin } from "./plugins/diff.ts";
import { jsonPlugin } from "./plugins/json.ts";
import { logsPlugin } from "./plugins/logs.ts";
import { markdownPlugin } from "./plugins/markdown.ts";
import { parquetPlugin } from "./plugins/parquet.ts";

export { composePlugins, type Plugin, type PluginContext };
export {
  createMarkdownEngine,
  createMarkdownFormatHandler,
  encodeMarkdownFormatPayload,
  encodeMarkdownPayload,
  markdownPlugin,
  parseMarkdownFormatOutput,
  parseMarkdownOutput,
  renderMarkdownSurface,
  type MarkdownBlock,
  type MarkdownEngine,
  type MarkdownFormatResult,
  type MarkdownListItem,
  type MarkdownSpan,
  type MarkdownSpanKind,
  type ParsedMarkdown,
} from "./plugins/markdown.ts";
export {
  createDiffEngine,
  diffPlugin,
  encodeDiffPayload,
  parseDiffOutput,
  renderDiffSurface,
  type DiffEngine,
  type DiffFileSummary,
  type DiffLine,
  type DiffLineKind,
  type ParsedDiff,
} from "./plugins/diff.ts";
export {
  createLogsEngine,
  encodeLogsPayload,
  logsPlugin,
  parseLogsOutput,
  renderTerminalSurface,
  type LogAnalysis,
  type LogCluster,
  type LogEntry,
  type LogLevel,
  type LogsEngine,
} from "./plugins/logs.ts";
export {
  createTableEngine,
  encodeTablePayload,
  parseTableOutput,
  type TableEngine,
  type TableQueryOptions,
  type TableQueryResult,
} from "./plugins/table.ts";

export {
  createDbEngine,
  encodeSqlCompletePayload,
  encodeSqlFormatPayload,
  encodeSqlGuardPayload,
  encodeSqlHighlightPayload,
  encodeSqlPlanPayload,
  parseSqlCompleteOutput,
  parseSqlFormatOutput,
  parseSqlGuardOutput,
  parseSqlHighlightOutput,
  parseSqlPlanOutput,
  renderSqlSurface,
  type DbEngine,
  type GuardedSql,
  type QueryPlanInputStep,
  type QueryPlanNode,
  type QueryPlanSummary,
  type SqlCompletionContext,
  type SqlCompletionItem,
  type SqlCompletionKind,
  type SqlCompletionResult,
  type SqlFormatResult,
  type SqlLine,
  type SqlQueryKind,
  type SqlSchemaCatalog,
  type SqlSchemaColumn,
  type SqlSchemaTable,
  type SqlToken,
  type SqlTokenKind,
} from "./plugins/db-engine.ts";
export {
  createDbAssistHandler,
  createDbFormatHandler,
  createDbSchemaCache,
  SQL_QUICK_KEYS,
  type DbSchemaCache,
} from "./plugins/db-intel.ts";
export {
  createDbPluginBundle,
  dbPack,
  dbPlugin,
  runSafeDbQuery,
  sanitizeCell,
  type DbPackOptions,
  type DbPluginBundle,
  type DbPluginOptions,
  type SafeDbQueryResult,
} from "./plugins/db.ts";
export {
  buildQueryViewBlocks,
  buildRunViewBlocks,
  createDbActionHandler,
  createDbRunStore,
  dbTabsBlock,
  sqlFilterAction,
  sqlQueryAction,
  type DbRunEntry,
  type DbRunStore,
} from "./plugins/db-runner.ts";

export {
  bytesToBase64,
  createParquetEngine,
  encodeParquetInspectPayload,
  encodeParquetSamplePayload,
  parseParquetInspectOutput,
  parseParquetSampleOutput,
  renderParquetSurface,
  type ParquetColumn,
  type ParquetEngine,
  type ParquetInspection,
  type ParquetKv,
  type ParquetMeta,
  type ParquetRowGroup,
  type ParquetSample,
} from "./plugins/parquet-engine.ts";
export {
  parquetPack,
  parquetPlugin,
  type ParquetFileRef,
  type ParquetListing,
  type ParquetPackOptions,
  type ParquetPluginOptions,
  type ParquetSource,
} from "./plugins/parquet.ts";
export {
  hasTrailingPar1,
  isValidParquetFileName,
  r2ParquetSource,
  readParquetFooterLen,
  type R2Bucket,
  type R2Object,
  type R2ObjectBody,
  type R2ParquetSourceOptions,
} from "./plugins/parquet-sources.ts";

export {
  createJsonEngine,
  encodeJsonFormatPayload,
  encodeJsonHighlightPayload,
  encodeJsonQueryPayload,
  encodeJsonSchemaPayload,
  parseJsonFormatOutput,
  parseJsonHighlightOutput,
  parseJsonQueryOutput,
  parseJsonSchemaOutput,
  renderJsonSurface,
  type JsonEngine,
  type JsonFormatResult,
  type JsonFormatStyle,
  type JsonLine,
  type JsonQueryMatch,
  type JsonQueryResult,
  type JsonSchemaField,
  type JsonSchemaReport,
  type JsonToken,
  type JsonTokenKind,
} from "./plugins/json-engine.ts";
export {
  createJsonFormatHandler,
  jsonPack,
  jsonPlugin,
  type JsonDocRef,
  type JsonListing,
  type JsonPackOptions,
  type JsonPluginOptions,
  type JsonSource,
} from "./plugins/json.ts";

export function defaultSurfacePlugins(modules: {
  markdown?: WebAssembly.Module;
  diff?: WebAssembly.Module;
  logs?: WebAssembly.Module;
  db?: WebAssembly.Module;
  parquet?: WebAssembly.Module;
  json?: WebAssembly.Module;
}): Plugin[] {
  const out: Plugin[] = [];
  if (modules.markdown) out.push(markdownPlugin(modules.markdown));
  if (modules.diff) out.push(diffPlugin(modules.diff));
  if (modules.logs) out.push(logsPlugin(modules.logs));
  if (modules.db) out.push(dbPlugin({ wasm: modules.db }));
  if (modules.parquet) out.push(parquetPlugin({ wasm: modules.parquet }));
  if (modules.json) out.push(jsonPlugin({ wasm: modules.json }));
  return out;
}
