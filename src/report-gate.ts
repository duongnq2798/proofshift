import { parseSonarDate } from "./report-closure.js";
import type { TargetMeasures } from "./report-measures.js";
import type { GateConditionFact, GatePointFact } from "./report-types.js";

/** The branch PRs merge into when the config does not name one. */
export const DEFAULT_BASE_BRANCH = "main";

const MS_PER_DAY = 24 * 60 * 60_000;

/** A base branch gate value the report can state: anything else Sonar or the ledger says is unknown. */
export type GateValue = "OK" | "ERROR";

export interface BaseGate {
  before: GateValue | undefined;
  after: GateValue | undefined;
}

function asGate(value: string | undefined): GateValue | undefined {
  return value === "OK" || value === "ERROR" ? value : undefined;
}

/** The history with a readable date, oldest first. */
function ordered(history: readonly GatePointFact[]): { at: number; value: string }[] {
  return history
    .map((point) => ({ at: parseSonarDate(point.date), value: point.value }))
    .filter((point) => Number.isFinite(point.at))
    .sort((a, b) => a.at - b.at);
}

/** The last value at or before `at`; undefined when there is none, or when `at` is not known. */
function valueAt(history: readonly GatePointFact[], at: number | undefined): GateValue | undefined {
  if (at === undefined) return undefined;
  return asGate(ordered(history).findLast((point) => point.at <= at)?.value);
}

/**
 * The base branch's gate before and after the night. The value the crew logged with `measures_start` and
 * `measures_end` wins; without it the history is read at those two times, so a later regeneration says the same.
 */
export function resolveBaseGate(measured: TargetMeasures, history: readonly GatePointFact[] | undefined): BaseGate {
  const past = history ?? [];
  return {
    before: asGate(measured.gateStart) ?? valueAt(past, measured.startAt),
    after: asGate(measured.gateEnd) ?? valueAt(past, measured.endAt),
  };
}

/**
 * When the gate went red: the first `ERROR` analysis after the last `OK`, looking only at the report's day (from
 * `dayStart`) up to `end`. Undefined when the history has no `ERROR` in that window.
 */
export function redSince(history: readonly GatePointFact[], dayStart: number, end: number | undefined): number | undefined {
  const day = ordered(history).filter((point) => point.at >= dayStart && (end === undefined || point.at <= end));
  const lastOk = day.findLastIndex((point) => point.value === "OK");
  return day.slice(lastOk + 1).find((point) => point.value === "ERROR")?.at;
}

/** The first millisecond of the report's date, from the last millisecond (`endOfDay`). */
export function startOfDay(endOfDayMs: number): number {
  return endOfDayMs - MS_PER_DAY + 1;
}

const COMPARATORS: Record<string, string> = { GT: ">", LT: "<", EQ: "=", NE: "!=" };

/** `new_duplicated_lines_density 12.0 (error if > 3.0)`. */
export function describeCondition(condition: GateConditionFact): string {
  const op = condition.comparator === undefined ? "" : (COMPARATORS[condition.comparator] ?? condition.comparator);
  const limit = [op, condition.errorThreshold].filter((part) => part !== undefined && part !== "").join(" ");
  return `${condition.metricKey} ${condition.actualValue ?? "unknown"}${limit === "" ? "" : ` (error if ${limit})`}`;
}
