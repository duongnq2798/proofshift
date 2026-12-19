import { parseUsdMicros } from "./budget.js";
import type { IssueRecord } from "./state.js";
import type { Ledger, LedgerEvent } from "./store.js";

const MS_PER_MINUTE = 60_000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

/** `2026-12-22T23:41:07+07:00`: the local time with its UTC offset (`offsetMinutes` is east of UTC). */
export function formatLocalIso(date: Date, offsetMinutes: number = -date.getTimezoneOffset()): string {
  const shifted = new Date(date.getTime() + offsetMinutes * MS_PER_MINUTE);
  const day = `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
  const time = `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`;
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  return `${day}T${time}${sign}${pad(Math.floor(abs / SECONDS_PER_MINUTE))}:${pad(abs % SECONDS_PER_MINUTE)}`;
}

/** The local calendar date (`YYYY-MM-DD`): the name of the night's ledger folder. */
export function localDate(date: Date): string {
  return formatLocalIso(date).slice(0, "YYYY-MM-DD".length);
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`;
  if (seconds < SECONDS_PER_HOUR) return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m${pad(seconds % SECONDS_PER_MINUTE)}s`;
  const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  return `${Math.floor(seconds / SECONDS_PER_HOUR)}h${pad(minutes)}m`;
}

function formatUsd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(2)}`;
}

/** `typescript:S2871` becomes `S2871`. */
export function shortRule(rule: string): string {
  return rule.slice(rule.indexOf(":") + 1);
}

function whereIs(record: IssueRecord): string {
  return record.line > 0 ? `${record.filePath}:${record.line}` : record.filePath;
}

/** How long the issue sat in the state it just left: from the previous history entry to this transition. */
function transitionDuration(record: IssueRecord, event: LedgerEvent): number | undefined {
  const index = record.history.findLastIndex((entry) => entry.from === event.from && entry.to === event.to);
  const [entry, before] = [record.history[index], record.history[index - 1]];
  if (entry === undefined || before === undefined) return undefined;
  return Date.parse(entry.at) - Date.parse(before.at);
}

export interface LogLineContext {
  record: IssueRecord | undefined;
  /** What the issue has cost so far, in Tirion usdMicros. */
  costMicros: number;
  offsetMinutes?: number;
}

function summary(event: LedgerEvent, context: LogLineContext): string {
  const isTransition = event.from !== undefined && event.to !== undefined;
  if (!isTransition) return `${event.kind}: ${event.detail}`;
  const duration = context.record === undefined ? undefined : transitionDuration(context.record, event);
  const extras = [
    ...(duration === undefined ? [] : [formatDuration(duration)]),
    ...(context.costMicros > 0 ? [formatUsd(context.costMicros)] : []),
  ];
  const tail = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  const why = event.to === "REFUSED" && event.detail !== "" ? ` — ${event.detail}` : "";
  return `${event.from} → ${event.to}${tail}${why}`;
}

/** One readable line per ledger event: time, agent, issue key, rule, location, what happened. */
export function formatLogLine(event: LedgerEvent, context: LogLineContext): string {
  const stamp = formatLocalIso(new Date(event.ts), context.offsetMinutes);
  const who = [`[${event.agent}]`];
  if (event.key !== undefined) who.push(event.key);
  if (context.record !== undefined) who.push(shortRule(context.record.rule), whereIs(context.record));
  return `${stamp} ${who.join(" ")} ${summary(event, context)}`;
}

export interface CrewLedgerOptions {
  sink: Pick<Ledger, "append">;
  print: (line: string) => void;
  lookup: (key: string) => Promise<IssueRecord | undefined>;
  /** Called with every event, for the budget. */
  observe?: (event: LedgerEvent) => void;
  offsetMinutes?: number;
}

/** Appends every event to the JSONL ledger and prints the same event as one log line. */
export class CrewLedger {
  private readonly cost = new Map<string, number>();

  constructor(private readonly options: CrewLedgerOptions) {}

  async append(event: LedgerEvent): Promise<void> {
    await this.options.sink.append(event);
    this.options.observe?.(event);
    if (event.key !== undefined && event.kind === "tirion") {
      this.cost.set(event.key, (this.cost.get(event.key) ?? 0) + parseUsdMicros(event.detail));
    }
    const record = event.key === undefined ? undefined : await this.options.lookup(event.key);
    this.options.print(
      formatLogLine(event, {
        record,
        costMicros: event.key === undefined ? 0 : (this.cost.get(event.key) ?? 0),
        ...(this.options.offsetMinutes === undefined ? {} : { offsetMinutes: this.options.offsetMinutes }),
      }),
    );
  }
}
