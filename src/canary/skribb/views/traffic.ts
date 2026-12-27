/** Requests over the health report's window, on its own so Overview and Health draw the same chart. */
import type { LeafBlock } from "../../blocks.ts";
import { clock, timeOf } from "../format.ts";
import type { Helse } from "../reports/helse.ts";
import { chart } from "./kit.ts";

export function requestChart(h: Helse | undefined): LeafBlock[] {
  const trend = h?.trend;
  const at = timeOf(h?.at);
  if (!h || !trend || at === null) return [];
  // Skribb leaves out hours with no traffic, so only a full window can be put on the clock.
  const full = trend.length === h.windowHours || trend.length === h.windowHours + 1;
  const labels = trend.map((_, i) => (full ? clock(Math.floor(at / 3_600_000 - (trend.length - 1 - i)) * 3_600_000) : `Hour ${i + 1}`));
  return chart(`Requests, last ${h.windowHours} hours`, "sparkline", labels, "Requests", trend);
}
