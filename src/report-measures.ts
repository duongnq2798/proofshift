import { parseKeyValues } from "./ledger-format.js";
import { timeOf } from "./report-ledger.js";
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
  /** When the first `measures_start` and the last `measures_end` were logged (ms); undefined when there is none. */
  startAt: number | undefined;
  endAt: number | undefined;
  /** The base branch gate the crew logged with them (`quality_gate=`), as written: `OK`, `ERROR`, `NONE` or `unknown`. */
  gateStart: string | undefined;
  gateEnd: string | undefined;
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

function eventOf(events: readonly LedgerEvent[], kind: string, target: string): LedgerEvent | undefined {
  const matching = events.filter((event) => event.kind === kind && parseKeyValues(event.detail).get("target") === target);
  return kind === "measures_start" ? matching[0] : matching.at(-1);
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
    const [startEvent, endEvent] = [eventOf(events, "measures_start", target), eventOf(events, "measures_end", target)];
    const [start, end] = [startEvent, endEvent].map((event) => (event === undefined ? undefined : parseKeyValues(event.detail)));
    return {
      target,
      startAt: startEvent === undefined ? undefined : timeOf(startEvent),
      endAt: endEvent === undefined ? undefined : timeOf(endEvent),
      gateStart: start?.get("quality_gate"),
      gateEnd: end?.get("quality_gate"),
      rows: REPORT_METRICS.map((metric) => {
        const [before, after] = [start?.get(metric), end?.get(metric)];
        return { metric, before: show(metric, before), after: show(metric, after), change: change(metric, before, after) };
      }),
    };
  });
}
