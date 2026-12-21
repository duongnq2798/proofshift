import { isUnknownCost, parseUsdMicros } from "./budget.js";
import { parseKeyValues } from "./ledger-format.js";
import type { LedgerEvent } from "./store.js";

const TERMINAL = new Set(["MERGED", "REFUSED"]);
const END_KINDS = new Set(["finished", "shutdown"]);
const SKIPPED_PREFIX = "skipped (";

export function timeOf(event: LedgerEvent): number {
  return Date.parse(event.ts);
}

/**
 * A Tirion run whose cost the ledger does not know: `usdMicros=unknown`, or `usdMicros=0`. Before P12a a missing
 * result file was logged as 0, and a real Tirion run never costs exactly nothing.
 */
export function isUnknownTirionCost(detail: string): boolean {
  return isUnknownCost(detail) || parseUsdMicros(detail) === 0;
}

/** The events with a readable time stamp, in ledger order. */
export function usableEvents(events: readonly LedgerEvent[]): LedgerEvent[] {
  return events.filter((event) => Number.isFinite(timeOf(event)));
}

// -------------------------------------------------------------- sessions

/** One run of the crew: it starts with its `sweep` event and ends with `finished` or `shutdown`, unless it was killed. */
export interface Session {
  events: LedgerEvent[];
  start: number;
  last: number;
  ended: boolean;
  /** How it ended, from its `finished` or `shutdown` entry: `signal`, `backlog-empty`, `budget`, `deadline`... */
  endedBy: string | undefined;
}

function toSession(events: LedgerEvent[]): Session {
  const times = events.map(timeOf);
  const end = events.find((event) => END_KINDS.has(event.kind));
  return {
    events,
    start: Math.min(...times),
    // A run ends at its own stop event; anything logged after it is outside the run.
    last: end === undefined ? Math.max(...times) : timeOf(end),
    ended: end !== undefined,
    endedBy: end === undefined ? undefined : end.detail.split(" ")[0],
  };
}

/** What each crew run did: when it started and ended, and how (`killed` when it left no end entry). */
export function describeRun(session: Session): { start: number; end: number; ending: string } {
  const ending = session.endedBy === undefined ? "killed (no finish entry)" : `ended by ${session.endedBy}`;
  return { start: session.start, end: session.last, ending };
}

/** Events logged after a run's stop event and before the next run starts (an operator's `requeue`, say) belong to no run. */
export function splitSessions(events: readonly LedgerEvent[]): Session[] {
  const groups: LedgerEvent[][] = [];
  for (const event of events) {
    const current = groups.at(-1);
    if (current === undefined || event.kind === "sweep") groups.push([event]);
    else if (!current.some((item) => END_KINDS.has(item.kind))) current.push(event);
  }
  return groups.map(toSession);
}

/** A run's wall-clock span: from its first to its last event. */
function spanMs(session: Session): number {
  return session.last - session.start;
}

/**
 * The time one run spent idle (`--stay`, empty backlog): from each `idle` event to the next `idle_end`. A run killed
 * in the middle of a wait has an `idle` with no `idle_end`; that span ends at the run's last event.
 */
export function idleMsOf(session: Session): number {
  return totalLength(idleSpans(session));
}

/** The idle waits of one run, as time spans (see `idleMsOf`). */
function idleSpans(session: Session): Interval[] {
  const spans: Interval[] = [];
  let since: number | undefined;
  for (const event of session.events) {
    const at = Math.min(timeOf(event), session.last);
    if (event.kind === "idle" && since === undefined) since = at;
    if (event.kind === "idle_end" && since !== undefined) {
      spans.push({ start: since, end: Math.max(since, at) });
      since = undefined;
    }
  }
  if (since !== undefined) spans.push({ start: since, end: Math.max(since, session.last) });
  return spans;
}

/** The time spans that make up a run's working time: its wall-clock span without its idle waits. */
function workingWindows(session: Session): Interval[] {
  return subtractSpans([{ start: session.start, end: session.last }], idleSpans(session));
}

// ------------------------------------------------------------- time spans

/** A span of time, in ms since the epoch. */
interface Interval {
  start: number;
  end: number;
}

function totalLength(spans: readonly Interval[]): number {
  return spans.reduce((sum, span) => sum + Math.max(0, span.end - span.start), 0);
}

/** The spans merged into disjoint ones, in order. */
function unionSpans(spans: readonly Interval[]): Interval[] {
  const sorted = spans.filter((span) => span.end > span.start).sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

/** What is left of one span when a hole is cut out of it: up to two pieces. */
function cut(span: Interval, hole: Interval): Interval[] {
  const pieces: Interval[] = [];
  if (hole.start > span.start) pieces.push({ start: span.start, end: Math.min(span.end, hole.start) });
  if (hole.end < span.end) pieces.push({ start: Math.max(span.start, hole.end), end: span.end });
  return pieces.filter((piece) => piece.end > piece.start);
}

function subtractSpans(spans: readonly Interval[], holes: readonly Interval[]): Interval[] {
  return holes.reduce((left, hole) => left.flatMap((span) => cut(span, hole)), [...spans]);
}

/** The parts of `a` that are also in `b`; both lists are disjoint. */
function intersectSpans(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  return a
    .flatMap((x) => b.map((y) => ({ start: Math.max(x.start, y.start), end: Math.min(x.end, y.end) })))
    .filter((span) => span.end > span.start);
}

/** The shift: the runs' wall-clock spans added up, idle waits included. The hours between runs are not in it. */
export function shiftMs(sessions: readonly Session[]): number | undefined {
  if (sessions.length === 0) return undefined;
  return sessions.reduce((sum, session) => sum + spanMs(session), 0);
}

/** The idle waits of every run, from the ledger's `idle` and `idle_end` events. */
export function idleMs(sessions: readonly Session[]): number {
  return sessions.reduce((sum, session) => sum + idleMsOf(session), 0);
}

/** The crew's working time: the runs' durations without their idle waits, and without the hours between runs. */
export function workingMs(sessions: readonly Session[]): number | undefined {
  const shift = shiftMs(sessions);
  return shift === undefined ? undefined : shift - idleMs(sessions);
}

/** The state each issue was last seen entering. */
export function lastStates(events: readonly LedgerEvent[]): Map<string, string> {
  const states = new Map<string, string>();
  for (const event of events) {
    if (event.kind === "transition" && event.key !== undefined && event.to !== undefined) states.set(event.key, event.to);
  }
  return states;
}

// --------------------------------------------------------------- crashes

/** A session that ended without `finished` or `shutdown` and was followed by another one. */
export interface Crash {
  /** The last ledger entry before the restart: the kill happened at or just after it. */
  at: number;
  restartedAt: number;
  inFlight: string[];
  /** What reconcile decided for each saved record on the restart, minus the ones that were already done. */
  decisions: string[];
  alreadyDone: number;
  /** Every issue that was in flight reached MERGED or REFUSED afterwards, with no error logged for it. */
  clean: boolean;
}

function inFlightKeys(events: readonly LedgerEvent[], session: Session): string[] {
  const upToKill = events.filter((event) => timeOf(event) <= session.last);
  const touched = new Set(session.events.flatMap((event) => (event.key === undefined ? [] : [event.key])));
  return [...lastStates(upToKill)].filter(([key, state]) => touched.has(key) && !TERMINAL.has(state)).map(([key]) => key);
}

function resumedCleanly(events: readonly LedgerEvent[], keys: readonly string[], restartedAt: number): boolean {
  const finals = lastStates(events);
  return keys.every((key) => {
    const settled = TERMINAL.has(finals.get(key) ?? "");
    const failed = events.some((event) => event.kind === "error" && event.key === key && timeOf(event) >= restartedAt);
    return settled && !failed;
  });
}

function describeCrash(events: readonly LedgerEvent[], session: Session, next: Session): Crash {
  const reconciled = next.events.filter((event) => event.kind === "reconcile");
  const isDone = (event: LedgerEvent): boolean => event.detail.startsWith(SKIPPED_PREFIX);
  const inFlight = inFlightKeys(events, session);
  return {
    at: session.last,
    restartedAt: next.start,
    inFlight,
    decisions: reconciled.filter((event) => !isDone(event)).map((event) => `${event.key ?? "?"}: ${event.detail}`),
    alreadyDone: reconciled.filter(isDone).length,
    clean: resumedCleanly(events, inFlight, next.start),
  };
}

export function findCrashes(events: readonly LedgerEvent[], sessions: readonly Session[]): Crash[] {
  return sessions.flatMap((session, index) => {
    const next = sessions[index + 1];
    return next === undefined || session.ended ? [] : [describeCrash(events, session, next)];
  });
}

export function downtimeMs(crashes: readonly Crash[]): number {
  return crashes.reduce((sum, crash) => sum + Math.max(0, crash.restartedAt - crash.at), 0);
}

// ------------------------------------------------------------ sonar wait

function overlapMs(start: number, end: number, crash: Crash): number {
  return Math.max(0, Math.min(end, crash.restartedAt) - Math.max(start, crash.at));
}

/** Time in SONAR_PENDING, without the time the crew was down. */
function waited(start: number, end: number, crashes: readonly Crash[]): number {
  const down = crashes.reduce((sum, crash) => sum + overlapMs(start, end, crash), 0);
  return Math.max(0, end - start - down);
}

/** Each PR's own stay in SONAR_PENDING, one span per stay. */
function pendingSpans(events: readonly LedgerEvent[]): Interval[] {
  const since = new Map<string, number>();
  const spans: Interval[] = [];
  for (const event of events) {
    if (event.kind !== "transition" || event.key === undefined) continue;
    const start = since.get(event.key);
    if (event.to === "SONAR_PENDING" && start === undefined) since.set(event.key, timeOf(event));
    if (event.from === "SONAR_PENDING" && event.to !== "SONAR_PENDING" && start !== undefined) {
      spans.push({ start, end: timeOf(event) });
      since.delete(event.key);
    }
  }
  // A PR still waiting when the ledger ends has waited until its last entry.
  const end = events.length === 0 ? 0 : Math.max(...events.map(timeOf));
  for (const start of since.values()) spans.push({ start, end });
  return spans;
}

/**
 * The waits of every PR added up, crash downtime removed. PRs that wait at the same time are counted once each, so
 * this can be longer than the time the crew was up: it is shown beside `sonarWaitMs`, never as a share of the shift.
 */
export function sonarWaitSumMs(events: readonly LedgerEvent[], crashes: readonly Crash[]): number {
  return pendingSpans(events).reduce((sum, span) => sum + waited(span.start, span.end, crashes), 0);
}

/**
 * The wall-clock time during which at least one PR was in SONAR_PENDING: the union of the PRs' waits, counted only
 * inside the crew's working time (the runs' spans without their idle waits, and without the crash downtime between
 * runs). A PR still pending when a run ended stops counting at that run's end and counts again from the next run's
 * start. So it never exceeds `workingMs(sessions)`.
 */
export function sonarWaitMs(
  events: readonly LedgerEvent[],
  crashes: readonly Crash[],
  sessions: readonly Session[] = splitSessions(events),
): number {
  const down = crashes.map((crash) => ({ start: crash.at, end: crash.restartedAt }));
  const working = unionSpans(subtractSpans(sessions.flatMap(workingWindows), down));
  return totalLength(intersectSpans(unionSpans(pendingSpans(events)), working));
}

// ----------------------------------------------------------------- spend

export interface Spend {
  /** The Tirion cost that is known: runs with an unknown cost add nothing here. */
  tirionMicros: number;
  /** Tirion runs whose cost is unknown: no result file (`unknown`), or the pre-P12a `usdMicros=0`. */
  tirionUnknownRuns: number;
  /** Of those, the runs logged as exactly `usdMicros=0`: the result file was missing before the P12a fix. */
  tirionZeroRuns: number;
  omegaMicros: number;
  /** Undefined when no triage event says how many tokens it used. */
  omegaTokens: number | undefined;
  tirionRuns: number;
  triageCalls: number;
  /** Triage decisions by who made them; `unknown` for events an older ledger wrote without a mode. */
  triageModes: { model: number; rules: number; unknown: number };
  /** Tirion usdMicros, runs and runs of unknown cost per issue key. */
  perKey: Map<string, { micros: number; runs: number; unknownRuns: number }>;
}

function addKey(perKey: Spend["perKey"], event: LedgerEvent): void {
  if (event.key === undefined) return;
  const entry = perKey.get(event.key) ?? { micros: 0, runs: 0, unknownRuns: 0 };
  perKey.set(event.key, {
    micros: entry.micros + parseUsdMicros(event.detail),
    runs: entry.runs + 1,
    unknownRuns: entry.unknownRuns + (isUnknownTirionCost(event.detail) ? 1 : 0),
  });
}

export function summarizeSpend(events: readonly LedgerEvent[]): Spend {
  const spend: Spend = {
    tirionMicros: 0,
    tirionUnknownRuns: 0,
    tirionZeroRuns: 0,
    omegaMicros: 0,
    omegaTokens: undefined,
    tirionRuns: 0,
    triageCalls: 0,
    triageModes: { model: 0, rules: 0, unknown: 0 },
    perKey: new Map(),
  };
  for (const event of events) {
    if (event.kind === "tirion") {
      spend.tirionRuns++;
      spend.tirionMicros += parseUsdMicros(event.detail);
      if (isUnknownTirionCost(event.detail)) spend.tirionUnknownRuns++;
      if (!isUnknownCost(event.detail) && parseUsdMicros(event.detail) === 0) spend.tirionZeroRuns++;
      addKey(spend.perKey, event);
    }
    if (event.kind === "triage" && event.detail.startsWith("route=")) addTriage(spend, event);
  }
  return spend;
}

/**
 * One triage call. When the rules decided, no model ran: tokens and cost count as 0 even if the event says
 * otherwise, because those numbers came from the stand-in provider before P12a.
 */
function addTriage(spend: Spend, event: LedgerEvent): void {
  spend.triageCalls++;
  spend.triageModes[event.mode ?? "unknown"]++;
  if (event.mode === "rules") return;
  spend.omegaMicros += parseUsdMicros(event.detail);
  const tokens = parseKeyValues(event.detail).get("tokens");
  if (tokens !== undefined) spend.omegaTokens = (spend.omegaTokens ?? 0) + Number(tokens);
}

/** Who decided the night's triage, said plainly: a rules decision is never presented as a model decision. */
export function describeTriage(modes: Spend["triageModes"]): string {
  const parts = [
    ...(modes.rules > 0 ? [`${modes.rules} rule-based, no model key on this machine`] : []),
    ...(modes.model > 0 ? [`${modes.model} by the model`] : []),
    ...(modes.unknown > 0 ? [`${modes.unknown} with no mode recorded`] : []),
  ];
  if (parts.length === 0) return "no triage decisions";
  if (modes.model === 0 && modes.unknown === 0) return "rule-based, no model key on this machine";
  if (modes.rules === 0 && modes.unknown === 0) return "model";
  return parts.join("; ");
}

/** The Tirion runs that ended in `permission_fail`. */
export function permissionFails(events: readonly LedgerEvent[]): LedgerEvent[] {
  return events.filter((event) => event.kind === "tirion" && parseKeyValues(event.detail).get("class") === "permission_fail");
}
