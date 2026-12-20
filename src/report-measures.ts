import { parseKeyValues } from "./ledger-format.js";
import { UNKNOWN } from "./report-types.js";
import { REPORT_METRICS } from "./sonar.js";
import type { LedgerEvent } from "./store.js";

const RATINGS = new Set(["sqale_rating", "reliability_rating", "security_rating"]);
const RATING_LETTERS = "ABCDE";

export interface MeasureRow {
  metric: string;
  before: string;
  after: string;
  change: string;
}

export interface TargetMeasures {
  target: string;
  rows: MeasureRow[];
}

/** Sonar answers a rating as `1.0` to `5.0`; the screen shows A to E. */
function show(metric: string, value: string | undefined): string {
  if (value === undefined) return UNKNOWN;
  if (!RATINGS.has(metric)) return value;
  return RATING_LETTERS[Math.round(Number(value)) - 1] ?? value;
}

function change(metric: string, before: string | undefined, after: string | undefined): string {
  if (before === undefined || after === undefined) return UNKNOWN;
  const [from, to] = [Number(before), Number(after)];
  if (Number.isNaN(from) || Number.isNaN(to)) return UNKNOWN;
  if (RATINGS.has(metric)) return to === from ? "unchanged" : to < from ? "better" : "worse";
  const delta = to - from;
  return delta > 0 ? `+${delta}` : String(delta);
}

function measuresOf(events: readonly LedgerEvent[], kind: string, target: string): Map<string, string> | undefined {
  const matching = events.filter((event) => event.kind === kind && parseKeyValues(event.detail).get("target") === target);
  const chosen = kind === "measures_start" ? matching[0] : matching.at(-1);
  return chosen === undefined ? undefined : parseKeyValues(chosen.detail);
}

/**
 * The first `measures_start` and the last `measures_end` of every target that has a `measures_start` that day.
 * A target the crew never measured gets no table: a block of unknowns says nothing.
 */
export function collectMeasures(events: readonly LedgerEvent[]): TargetMeasures[] {
  const started = events
    .filter((event) => event.kind === "measures_start")
    .flatMap((event) => parseKeyValues(event.detail).get("target") ?? []);
  return [...new Set(started)].map((target) => {
    const [start, end] = [measuresOf(events, "measures_start", target), measuresOf(events, "measures_end", target)];
    return {
      target,
      rows: REPORT_METRICS.map((metric) => {
        const [before, after] = [start?.get(metric), end?.get(metric)];
        return { metric, before: show(metric, before), after: show(metric, after), change: change(metric, before, after) };
      }),
    };
  });
}
