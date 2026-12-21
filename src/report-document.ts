import { UNKNOWN_RUN_MICROS } from "./budget.js";
import { formatDuration, formatLocalIso } from "./crew-log.js";
import { formatClock, formatSpend, formatUsd, oneLine, plural, ReportLinks } from "./report-format.js";
import { creationTimes, endOfDay, recordsAsOf } from "./report-as-of.js";
import { classifyMerges, countVerdicts, type MergeVerdict } from "./report-closure.js";
import {
  buildIssueViews,
  describeIssue,
  failedConditions,
  mergedInLedger,
  mergeSide,
  refusals,
  retirements,
  setbacks,
  shippedRows,
  targetOf,
  type IssueView,
  type Refusal,
  type Retirement,
  type Setback,
  type ShippedRow,
} from "./report-issues.js";
import {
  describeRun,
  describeTriage,
  downtimeMs,
  findCrashes,
  idleMs,
  permissionFails,
  shiftMs,
  sonarWaitMs,
  sonarWaitSumMs,
  splitSessions,
  summarizeSpend,
  timeOf,
  usableEvents,
  workingMs,
  type Crash,
  type Session,
  type Spend,
} from "./report-ledger.js";
import { DEFAULT_BASE_BRANCH, describeCondition, redSince, resolveBaseGate, startOfDay, type BaseGate } from "./report-gate.js";
import { collectMeasures, type TargetMeasures } from "./report-measures.js";
import { DEFAULT_SONAR_URL } from "./sonar.js";
import {
  countOutcomes,
  decisionTopic,
  fateOf,
  outcomeOfView,
  outcomesByIssue,
  type SonarIssueOutcome,
} from "./report-outcomes.js";
import {
  UNKNOWN,
  type Block,
  type Cell,
  type GateNowFact,
  type Item,
  type ReportDocument,
  type ReportInput,
  type Section,
} from "./report-types.js";
import type { LedgerEvent } from "./store.js";

const MAX_NEEDS = 3;

const isDone = (view: IssueView): boolean => view.state === "MERGED" || view.state === "REFUSED";

/** Everything the sections draw on; built once from the ledger and the checkpoints. */
interface Night {
  events: LedgerEvent[];
  known: boolean;
  views: IssueView[];
  sessions: Session[];
  crashes: Crash[];
  spend: Spend;
  links: ReportLinks;
  offset: number;
  /** First event to last event: includes the idle hours between runs. */
  runtimeMs: number | undefined;
  /** The crew runs' durations without their idle waits. */
  workMs: number | undefined;
  /** The crew runs' wall-clock spans, idle waits included. */
  shiftMs: number | undefined;
  /** Some run logged an `idle` event (`--stay`). */
  stayed: boolean;
  /** The idle waits, from the `idle` and `idle_end` events. */
  idleMs: number;
  /** The PRs whose `→ MERGED` transition is in this date's ledger. Earlier merges are in earlier reports. */
  merged: ShippedRow[];
  /** How many PRs merged on earlier and on later days than the report's (their records are still in the checkpoints). */
  otherMerges: { earlier: number; later: number };
  /** What each merge did for its Sonar issue, for every merged record, earlier days included. */
  verdicts: Map<IssueView, MergeVerdict>;
  /** One entry per Sonar issue, whatever keys it was queued under. */
  outcomes: SonarIssueOutcome[];
  /** The standing refusals: Sonar issues nobody has fixed and the crew declined. */
  refused: Refusal[];
  open: IssueView[];
  /** What the operator wrote down afterwards (`crew note`); not part of the crew's own timeline. */
  notes: LedgerEvent[];
  input: ReportInput;
}

const NOTE_KIND = "operator_note";

/** The refusals that stand, in the order they were made: one per refused Sonar issue. */
function standingRefusals(views: readonly IssueView[], outcomes: readonly SonarIssueOutcome[]): Refusal[] {
  const standing = new Set(outcomes.flatMap((item) => (item.refusal === undefined ? [] : [item.refusal.view])));
  return refusals(views).filter((refusal) => standing.has(refusal.view));
}

function countOtherMerges(views: readonly IssueView[], input: ReportInput): { earlier: number; later: number } {
  const counts = { earlier: 0, later: 0 };
  for (const view of views) {
    if (view.state === "MERGED" && !mergedInLedger(view)) counts[mergeSide(view, input.date, input.offsetMinutes ?? 0)] += 1;
  }
  return counts;
}

/**
 * The instant the backlog is read at: the end of the report's date, or the night's last ledger event when the night
 * ran past midnight (the ledger folder is named for the day the crew started). Resolved upstream is judged the same
 * way: from the date's own ledger (`superseded` events) and the records as of this instant, so a retirement on a
 * later day does not count. Sonar's `closeDate`, the analyses and the PR facts are read as they are now.
 */
function backlogCutoff(input: ReportInput, events: readonly LedgerEvent[]): number {
  return events.reduce((latest, event) => Math.max(latest, timeOf(event)), endOfDay(input.date, input.offsetMinutes ?? 0));
}

function buildNight(input: ReportInput): Night {
  const usable = usableEvents(input.events);
  // A note is written after the night, so it must not stretch the night's runtime or end a run.
  const events = usable.filter((event) => event.kind !== NOTE_KIND);
  const notes = usable.filter((event) => event.kind === NOTE_KIND);
  const views = buildIssueViews(recordsAsOf(input.records, backlogCutoff(input, events), creationTimes(input.allEvents ?? input.events)), events);
  const outcomes = outcomesByIssue(views);
  const verdicts = classifyMerges(outcomes, input.facts, input.targets);
  const sessions = splitSessions(events);
  const spend = summarizeSpend(events);
  const links = new ReportLinks(input.targets, input.sonarUrl);
  const times = events.map(timeOf);
  return {
    events,
    known: events.length > 0 || input.records.length > 0,
    views,
    sessions,
    crashes: findCrashes(events, sessions),
    spend,
    links,
    offset: input.offsetMinutes ?? 0,
    runtimeMs: times.length === 0 ? undefined : Math.max(...times) - Math.min(...times),
    workMs: workingMs(sessions),
    shiftMs: shiftMs(sessions),
    stayed: events.some((event) => event.kind === "idle"),
    idleMs: idleMs(sessions),
    merged: shippedRows(views.filter(mergedInLedger), spend, links, (view) => verdicts.get(view)?.text ?? UNKNOWN),
    // The merges of other days are counted from the checkpoints as they are now: later ones are not merged as of this date.
    otherMerges: countOtherMerges(buildIssueViews(input.records, events), input),
    verdicts,
    outcomes,
    refused: standingRefusals(views, outcomes),
    open: views.filter((view) => view.state !== "MERGED" && view.state !== "REFUSED"),
    notes,
    input,
  };
}

const clock = (night: Night, ms: number): string => formatClock(ms, night.offset);
const link = (href: string | undefined): { href?: string } => (href === undefined ? {} : { href });

function issueHref(night: Night, view: IssueView): string | undefined {
  return night.links.forIssue(targetOf(view), view.prNumber, view.record?.sonarIssueKey);
}

function totalMicros(night: Night): number {
  return night.spend.tirionMicros + night.spend.omegaMicros;
}

/** The night's spend; Tirion runs with no result file are named, not counted as free. */
function totalSpend(night: Night): string {
  return formatSpend(totalMicros(night), night.spend.tirionUnknownRuns);
}

function joinTimes(times: readonly string[]): string {
  return times.length < 2 ? (times[0] ?? "") : `${times.slice(0, -1).join(", ")} and ${times.at(-1) ?? ""}`;
}

// -------------------------------------------------------------- headline

function crashPart(night: Night): string {
  const { crashes } = night;
  if (!night.known) return UNKNOWN;
  if (crashes.length === 0) return "no crashes";
  const times = joinTimes(crashes.map((crash) => clock(night, crash.at)));
  const clean = crashes.every((crash) => crash.clean);
  return `${plural(crashes.length, "crash", "crashes")} at ${times}, ${clean ? "resumed cleanly" : "not all resumed cleanly"}`;
}

function count(night: Night, value: number): string {
  return night.known ? String(value) : UNKNOWN;
}

const shippedViews = (night: Night): IssueView[] => night.merged.map((row) => row.view);

/** The merges that were not a fix, each named only when there are some. */
function mergeTrouble(counts: ReturnType<typeof countVerdicts>): string[] {
  const late = counts["not-closing"];
  return [
    ...(late > 0 ? [`${plural(late, "merge")} did not close ${late === 1 ? "its issue" : "their issues"}`] : []),
    ...(counts.redundant > 0 ? [plural(counts.redundant, "redundant merge")] : []),
    ...(counts["no-op"] > 0 ? [plural(counts["no-op"], "no-op merge")] : []),
  ];
}

/**
 * `4 PRs merged · 4 Sonar issues closed`, then what went wrong with some merges. Only this date's merges count;
 * an issue counts as closed when the merge that closed it is among them.
 */
function mergedPart(night: Night): string[] {
  const counts = countVerdicts(shippedViews(night), night.verdicts);
  const total = night.merged.length;
  if (!night.known) return [`${UNKNOWN} PRs merged`, `${UNKNOWN} Sonar issues closed`];
  const allUnknown = total > 0 && counts.unknown === total;
  const closed = allUnknown ? UNKNOWN : String(counts.fixed);
  const unknown = counts.unknown > 0 && !allUnknown ? [`${plural(counts.unknown, "merge")} unknown`] : [];
  return [
    `${plural(total, "PR")} merged`,
    `${closed} Sonar ${closed === "1" ? "issue" : "issues"} closed`,
    ...mergeTrouble(counts),
    ...unknown,
  ];
}

/** After a `--stay` run: `shift 6h31m, of which 3h12m working (49%), 3h19m idle`. Both numbers come from the ledger. */
function stayedShift(night: Night): string {
  const shift = night.shiftMs ?? 0;
  const working = night.workMs ?? 0;
  const percent = shift > 0 ? `${Math.round((working / shift) * 100)}%` : UNKNOWN;
  return `shift ${formatDuration(shift)}, of which ${formatDuration(working)} working (${percent}), ${formatDuration(night.idleMs)} idle`;
}

/** One run: `Night shift 6h41m`. Several: `4 crew runs, 56m42s of work`, never the span from first to last event. */
function shiftPart(night: Night): string {
  const duration = night.workMs === undefined ? UNKNOWN : formatDuration(night.workMs);
  if (night.stayed) return night.sessions.length < 2 ? `Night ${stayedShift(night)}` : `${night.sessions.length} crew runs, ${stayedShift(night)}`;
  if (night.sessions.length < 2) return `Night shift ${duration}`;
  return `${night.sessions.length} crew runs, ${duration} of work`;
}

/** The headline counts Sonar issues, not keys and not PRs. */
function headline(night: Night): string {
  const counts = countOutcomes(night.outcomes);
  const parts = [
    shiftPart(night),
    ...mergedPart(night),
    `${count(night, counts.refused)} refused`,
    `${count(night, counts.open)} still open`,
    ...(counts.resolved > 0 ? [`${counts.resolved} resolved upstream`] : []),
    crashPart(night),
    night.events.length === 0 ? UNKNOWN : totalSpend(night),
  ];
  return parts.join(" · ");
}

// ------------------------------------------------------------- needs you

/** An error whose record is still unfinished. One that later ended MERGED or REFUSED is history: "What broke". */
function pendingErrors(night: Night): LedgerEvent[] {
  const seen = new Set<string>();
  return night.events
    .filter((event) => event.kind === "error")
    .filter((event) => !seen.has(`${event.key}`) && seen.add(`${event.key}`))
    .filter((event) => {
      const view = night.views.find((item) => item.key === event.key);
      return view === undefined || !isDone(view);
    });
}

function oddFailures(night: Night): Item[] {
  return pendingErrors(night).map((event) => {
    const view = night.views.find((item) => item.key === event.key);
    const where = view === undefined ? "" : ` on ${describeIssue(view)} (now ${view.state})`;
    const href = view === undefined ? undefined : issueHref(night, view);
    return { cell: { text: `Something failed oddly${where}: ${oneLine(event.detail)}`, ...link(href) } };
  });
}

/** A PR that is waiting, unless an error already brought its issue to the list. */
function waitingPrs(night: Night): Item[] {
  const failed = new Set(pendingErrors(night).map((event) => event.key));
  return night.open
    .filter((view) => view.prNumber !== undefined && !failed.has(view.key))
    .map((view) => ({
      cell: {
        text: `PR #${view.prNumber ?? 0} (${describeIssue(view)}) is waiting in ${view.state}.`,
        ...link(issueHref(night, view)),
      },
    }));
}

function decisions(night: Night): Item[] {
  return night.refused
    .filter((refusal) => refusal.needsDecision)
    .map((refusal) => ({
      cell: {
        text: `${describeIssue(refusal.view)}: needs a human decision: ${decisionTopic(refusal)}`,
        ...link(issueHref(night, refusal.view)),
      },
    }));
}

/** The failing conditions of the base branch gate now, or that it is green now; empty when the live read failed. */
function gateNowText(now: GateNowFact | undefined): string {
  if (now === undefined) return "";
  if (now.status === "OK") return " It is green now.";
  if (now.status !== "ERROR") return "";
  const failing = now.failing.map(describeCondition).join("; ");
  return failing === "" ? " Now: still red." : ` Now: ${failing}.`;
}

function gateSinceText(night: Night, measured: TargetMeasures): string {
  const history = night.input.facts?.gateHistory?.[measured.target];
  if (history === undefined) return "";
  const dayStart = startOfDay(endOfDay(night.input.date, night.offset));
  const since = redSince(history, dayStart, measured.endAt);
  return since === undefined ? "" : ` since the analysis of ${clock(night, since)}`;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

/** A base branch whose gate is red at the end of the night: every PR passed its own gate, and the base still failed. */
function redBaseGates(night: Night): Item[] {
  return collectMeasures(night.events).flatMap((measured): Item[] => {
    const target = night.input.targets.find((item) => item.name === measured.target);
    if (target === undefined || baseGateOf(night, measured).after !== "ERROR") return [];
    const branch = target.baseBranch ?? DEFAULT_BASE_BRANCH;
    const base = night.input.sonarUrl ?? DEFAULT_SONAR_URL;
    const href = `${stripTrailingSlashes(base)}/summary/new_code?id=${encodeURIComponent(target.sonarProject)}&branch=${encodeURIComponent(branch)}`;
    const text = `${target.name}: the quality gate of the base branch (${branch}) is red${gateSinceText(night, measured)}.${gateNowText(night.input.facts?.gateNow?.[target.name])}`;
    return [{ cell: { text, href } }];
  });
}

function needsYou(night: Night): Section {
  const all = [...redBaseGates(night), ...oddFailures(night), ...waitingPrs(night), ...decisions(night)];
  const shown = all.slice(0, MAX_NEEDS);
  const blocks: Block[] =
    shown.length === 0
      ? [{ kind: "p", cell: { text: "Nothing is waiting for you." } }]
      : [{ kind: "list", items: shown, timeline: false }];
  if (all.length > shown.length) {
    blocks.push({ kind: "p", cell: { text: `${plural(all.length - shown.length, "more item")} below; we kept this list to ${MAX_NEEDS}.` } });
  }
  return { title: "Needs you", blocks };
}

// ----------------------------------------------------------- what shipped

const SHIPPED_HEAD = [
  "PR",
  "Rule",
  "File",
  "Δ cognitive complexity",
  "Sonar PR gate",
  "Behavior gate",
  "Tirion attempts",
  "Cost",
  "Result",
];

function mergedSummary(night: Night): string {
  const counts = countVerdicts(shippedViews(night), night.verdicts);
  const parts = [
    [counts.fixed, "closed a Sonar issue"],
    [counts["not-closing"], "did not close the Sonar issue"],
    [counts.redundant, "redundant"],
    [counts["no-op"], "no-op (changed nothing)"],
    [counts.unknown, "unknown"],
  ] as const;
  const listed = parts.filter(([n]) => n > 0).map(([n, text]) => `${n} ${text}`);
  const tail = counts.fixed === night.merged.length ? "" : `: ${listed.join(", ")}`;
  return `We merged ${plural(night.merged.length, "PR")}${tail}.`;
}

/** `N PRs merged on earlier days and M on later days are in those days' reports.`, with only the parts that are not zero. */
function otherDaysText({ earlier, later }: { earlier: number; later: number }): string | undefined {
  const early = (n: number): string => (n === 1 ? "an earlier day" : "earlier days");
  const late = (n: number): string => (n === 1 ? "a later day" : "later days");
  if (earlier > 0 && later > 0) {
    return `${plural(earlier, "PR")} merged on ${early(earlier)} and ${later} on ${late(later)} are in those days' reports.`;
  }
  const [n, when] = earlier > 0 ? [earlier, early(earlier)] : [later, late(later)];
  if (n === 0) return undefined;
  return n === 1 ? `1 PR merged on ${when} is in that day's report.` : `${n} PRs merged on ${when} are in those days' reports.`;
}

function earlierLine(night: Night): Block[] {
  const text = otherDaysText(night.otherMerges);
  return text === undefined ? [] : [{ kind: "p", cell: { text } }];
}

function shipped(night: Night): Section {
  if (night.merged.length === 0) {
    const text = night.known ? "We merged nothing." : UNKNOWN;
    return { title: "What shipped", blocks: [{ kind: "p", cell: { text } }, ...earlierLine(night)] };
  }
  const note =
    "Δ is the file's cognitive complexity in the PR analysis minus its value on the base branch. Unknown means Sonar gave us no number.";
  return {
    title: "What shipped",
    blocks: [
      { kind: "p", cell: { text: mergedSummary(night) } },
      { kind: "table", head: SHIPPED_HEAD, rows: night.merged.map((row) => row.cells) },
      ...earlierLine(night),
      { kind: "p", cell: { text: note } },
    ],
  };
}

// --------------------------------------------------------- before → after

const BASE_GATE_LABEL = "Quality gate (base branch)";

/** `unchanged`, `worse` (turned red) or `better` (turned green); unknown when either side is. */
function gateChange({ before, after }: BaseGate): string {
  if (before === undefined || after === undefined) return UNKNOWN;
  if (before === after) return "unchanged";
  return after === "ERROR" ? "worse" : "better";
}

/** The base branch gate of every measured target, as the report states it. */
function baseGateOf(night: Night, measured: TargetMeasures): BaseGate {
  return resolveBaseGate(measured, night.input.facts?.gateHistory?.[measured.target]);
}

function gateRow(gate: BaseGate): Cell[] {
  return [BASE_GATE_LABEL, gate.before ?? UNKNOWN, gate.after ?? UNKNOWN, gateChange(gate)].map((text) => ({ text }));
}

function beforeAfter(night: Night): Section {
  const measured = collectMeasures(night.events);
  if (measured.length === 0) {
    return { title: "Before → after", blocks: [{ kind: "p", cell: { text: `No Sonar measures in the ledger: ${UNKNOWN}.` } }] };
  }
  const blocks = measured.flatMap((target): Block[] => [
    { kind: "sub", title: target.target },
    {
      kind: "table",
      head: ["Measure", "Before", "After", "Change"],
      rows: [
        ...target.rows.map((row): Cell[] => [row.metric, row.before, row.after, row.change].map((text) => ({ text }))),
        gateRow(baseGateOf(night, target)),
      ],
    },
  ]);
  const note =
    "After is Sonar's latest analysis of the base branch when the shift ended. Merges Sonar had not analysed yet are not in it.";
  return { title: "Before → after", blocks: [...blocks, { kind: "p", cell: { text: note } }] };
}

// -------------------------------------------------------------- what broke

interface Entry {
  at: number;
  time: string;
  text: string;
  href?: string;
}

function crashEntries(night: Night, crash: Crash): Entry[] {
  const flight = crash.inFlight.map((key) => night.views.find((view) => view.key === key)).flatMap((view) => (view === undefined ? [] : [describeIssue(view)]));
  const held = flight.length === 0 ? "Nothing was in flight." : `In flight: ${flight.join("; ")}.`;
  const down = formatDuration(Math.max(0, crash.restartedAt - crash.at));
  const verdict = crash.clean ? "We resumed cleanly: everything in flight reached MERGED or REFUSED with no error." : "We did not resume cleanly: some issue in flight is not finished or logged an error.";
  const base = { at: crash.restartedAt, time: "" };
  return [
    { at: crash.at, time: clock(night, crash.at), text: `Crash. This is the last ledger entry before the kill. ${held}` },
    { at: crash.restartedAt, time: clock(night, crash.restartedAt), text: `We restarted after ${down} down. ${verdict}` },
    ...crash.decisions.map((text) => ({ ...base, text: `Reconcile ${text}` })),
    ...(crash.alreadyDone > 0 ? [{ ...base, text: `Reconcile skipped ${plural(crash.alreadyDone, "issue")} that were already done.` }] : []),
  ];
}

function setbackEntry(night: Night, item: Setback): Entry {
  const { view } = item;
  const failed = failedConditions(view, item.at);
  const what =
    item.kind === "gate"
      ? `Sonar gate failed on PR #${view.prNumber ?? "?"}${failed === "" ? "" : ` (${failed})`}`
      : `Attempt failed before the PR (${item.note})`;
  const end = fateOf(night.outcomes, night.verdicts, view);
  const href = issueHref(night, view);
  return { at: item.at, time: clock(night, item.at), text: `${describeIssue(view)}: ${what}. ${end}`, ...link(href) };
}

function permissionEntries(night: Night): Entry[] {
  return permissionFails(night.events).map((event) => {
    const view = night.views.find((item) => item.key === event.key);
    const who = view === undefined ? (event.key ?? "unknown issue") : describeIssue(view);
    const text = `${who}: Tirion asked for something it may not do unattended. We refused; nobody was woken up.`;
    return { at: timeOf(event), time: clock(night, timeOf(event)), text };
  });
}

const GATE_COULD_NOT_RUN = "behavior gate could not run:";

/** A refusal because the behavior gate itself broke (crashed baseline, missing tool): an operator can `requeue` it. */
function gateErrorEntries(night: Night): Entry[] {
  return night.events
    .filter((event) => event.kind === "transition" && event.to === "REFUSED" && event.detail.startsWith(GATE_COULD_NOT_RUN))
    .map((event) => {
      const view = night.views.find((item) => item.key === event.key);
      const who = view === undefined ? (event.key ?? "unknown issue") : describeIssue(view);
      const text = `${who}: ${oneLine(event.detail)}. Refused without a Tirion retry; an operator can requeue it.`;
      return { at: timeOf(event), time: clock(night, timeOf(event)), text, ...(view === undefined ? {} : link(issueHref(night, view))) };
    });
}

/** The operator moved a REFUSED issue back to QUEUED (`crew requeue`), with a reason. */
function requeueEntries(night: Night): Entry[] {
  return night.events
    .filter((event) => event.kind === "requeued")
    .map((event) => {
      const view = night.views.find((item) => item.key === event.key);
      const who = view === undefined ? (event.key ?? "unknown issue") : describeIssue(view);
      const text = `${who}: an operator requeued it after we refused it (reason: ${oneLine(event.detail)}).`;
      return { at: timeOf(event), time: clock(night, timeOf(event)), text, ...(view === undefined ? {} : link(issueHref(night, view))) };
    });
}

const DUPLICATE_CAUSE = "Cause: key included the file blob; fixed in P12b.";

function retirementEntry(night: Night, item: Retirement): Entry {
  const pr = item.view.prNumber === undefined ? "" : ` PR #${item.view.prNumber} closed (superseded), branch kept.`;
  const text = `${describeIssue(item.view)}: retired, not run again (${item.reason}).${item.closedPr ? pr : ""}`;
  return { at: item.at, time: clock(night, item.at), text, ...link(issueHref(night, item.view)) };
}

/** Superseded records, and a line that counts the duplicate PRs the crew closed. */
function retirementEntries(night: Night): Entry[] {
  const items = retirements(night.views);
  const duplicates = items.filter((item) => item.duplicate && item.closedPr);
  const last = duplicates.at(-1);
  const summary =
    last === undefined
      ? []
      : [{ at: last.at, time: clock(night, last.at), text: `${plural(duplicates.length, "duplicate PR")} closed (superseded). ${DUPLICATE_CAUSE}` }];
  return [...items.map((item) => retirementEntry(night, item)), ...summary];
}

/** How a record that logged an error ended, so an error that was resolved reads as history. */
function laterEnd(view: IssueView): string {
  if (view.state === "MERGED") return `later ended merged${view.prNumber === undefined ? "" : ` as PR #${view.prNumber}`}`;
  if (view.state === "REFUSED") return `later ended refused (${oneLine(view.record?.refusedReason ?? UNKNOWN)})`;
  return `is still ${view.state}`;
}

function errorEntries(night: Night): Entry[] {
  return night.events
    .filter((event) => event.kind === "error")
    .map((event) => {
      const view = night.views.find((item) => item.key === event.key);
      const ending = view === undefined ? "" : `${describeIssue(view)} ${laterEnd(view)}.`;
      const base = `Error from ${event.agent}${event.key === undefined ? "" : ` on ${event.key}`}: ${oneLine(event.detail)}`;
      const text = ending === "" ? base : `${base.replace(/\.$/, "")}. ${ending.trim()}`;
      return { at: timeOf(event), time: clock(night, timeOf(event)), text };
    });
}

/** What the operator wrote afterwards, placed at the time it is about and labelled with when it was written. */
function noteEntries(night: Night): Entry[] {
  return night.notes.map((event) => {
    const about = Date.parse(event.about ?? "");
    const at = Number.isFinite(about) ? about : timeOf(event);
    const written = formatLocalIso(new Date(timeOf(event)), night.offset);
    return { at, time: clock(night, at), text: `operator note, written ${written}: ${oneLine(event.detail, 400)}` };
  });
}

/** The same sentence at the same minute is said once (two failed attempts of one issue read alike). */
function withoutRepeats(entries: readonly Entry[]): Entry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => !seen.has(`${entry.time}|${entry.text}`) && seen.add(`${entry.time}|${entry.text}`));
}

function unfinishedEntry(night: Night): Entry[] {
  const last = night.sessions.at(-1);
  if (last === undefined || last.ended) return [];
  const text = "The ledger ends without a finish entry. Either the crew was killed and not restarted, or it is still running.";
  return [{ at: last.last, time: clock(night, last.last), text }];
}

function broke(night: Night): Section {
  const entries: Entry[] = [
    ...night.crashes.flatMap((crash) => crashEntries(night, crash)),
    ...setbacks(night.views).map((item) => setbackEntry(night, item)),
    ...permissionEntries(night),
    ...gateErrorEntries(night),
    ...requeueEntries(night),
    ...retirementEntries(night),
    ...errorEntries(night),
    ...noteEntries(night),
    ...unfinishedEntry(night),
  ];
  const timeline = withoutRepeats(entries.sort((a, b) => a.at - b.at));
  const title = "What broke, and what we did about it";
  if (timeline.length === 0) {
    const text = night.known
      ? "Nothing broke tonight: the ledger shows no crash, failed gate, permission request or error."
      : UNKNOWN;
    return { title, blocks: [{ kind: "p", cell: { text } }] };
  }
  const items = timeline.map((entry): Item => ({ time: entry.time, cell: { text: entry.text, ...link(entry.href) } }));
  return { title, blocks: [{ kind: "list", items, timeline: true }] };
}

// ---------------------------------------------------------------- refused

function refused(night: Night): Section {
  const title = "What we refused to touch";
  if (night.refused.length === 0) {
    return { title, blocks: [{ kind: "p", cell: { text: night.known ? "We refused nothing." : UNKNOWN } }] };
  }
  const items = night.refused.map(({ view, reason }): Item => {
    const keys = outcomeOfView(night.outcomes, view)?.views.map((record) => record.key) ?? [view.key];
    return { cell: { text: `${keys.join(", ")} · ${describeIssue(view)} — ${reason}`, ...link(issueHref(night, view)) } };
  });
  return {
    title,
    blocks: [
      { kind: "p", cell: { text: `We left ${plural(items.length, "issue")} alone.` } },
      { kind: "list", items, timeline: false },
    ],
  };
}

// ---------------------------------------------------------------- receipt

function tokens(value: number | undefined): string {
  return value === undefined ? "tokens unknown" : `${value} tokens`;
}

/** The share of the working time spent waiting on SonarQube; the wait is held to `[0, workMs]`, so it is never below 0% or above 100%. */
export function timeSplit(workMs: number | undefined, waitMs: number): string {
  if (workMs === undefined || workMs <= 0) return UNKNOWN;
  const active = workMs;
  const waiting = Math.min(Math.max(waitMs, 0), active);
  const working = Math.round(((active - waiting) / active) * 100);
  return `${working}% working, ${100 - working}% waiting`;
}

/** Only when some Tirion run logged `usdMicros=unknown`: how many, and what the budget assumed for them. */
function unknownCostRows(night: Night): [string, string][] {
  const runs = night.spend.tirionUnknownRuns - night.spend.tirionZeroRuns;
  if (runs === 0) return [];
  const each = formatUsd(UNKNOWN_RUN_MICROS);
  return [["Runs with unknown cost", `${runs} (Tirion left no result file; the budget counted ${each} for each)`]];
}

/** Why the cost of some Tirion runs is unknown: the pre-P12a zero, or a result file that is missing now. */
function unknownReason(spend: Spend): string {
  const [zero, missing] = [spend.tirionZeroRuns, spend.tirionUnknownRuns - spend.tirionZeroRuns];
  if (missing === 0) return "before the P12a fix";
  if (zero === 0) return "no result file";
  return `${zero} before the P12a fix, ${missing} with no result file`;
}

/** `$1.01 known + 4 runs of unknown cost (before the P12a fix)`: unknown runs are named, never counted as free. */
function tirionSpend(spend: Spend): string {
  const tail = "tokens unknown (Tirion reports USD only)";
  if (spend.tirionUnknownRuns === 0) return `${formatUsd(spend.tirionMicros)} · ${tail}`;
  const runs = `${plural(spend.tirionUnknownRuns, "run")} of unknown cost (${unknownReason(spend)})`;
  const known = spend.tirionMicros === 0 ? "" : `${formatUsd(spend.tirionMicros)} known + `;
  return `${known}${runs} · ${tail}`;
}

/** Every crew run: a night is rarely one run. */
function runRows(night: Night): [string, string][] {
  const runs = night.sessions.map(describeRun);
  if (runs.length === 0) return [];
  const rows = runs.map((run, index): [string, string] => [
    `Run ${index + 1}`,
    `${clock(night, run.start)} → ${clock(night, run.end)} (${formatDuration(run.end - run.start)}), ${run.ending}`,
  ]);
  return [["Crew runs", plural(runs.length, "run")], ...rows];
}

/** Only after a `--stay` run: the shift's wall-clock span and the idle time inside it, so idle is never read as work. */
function shiftRows(night: Night): [string, string][] {
  if (!night.stayed) return [];
  return [
    ["Shift (sum of the crew runs, idle included)", night.shiftMs === undefined ? UNKNOWN : formatDuration(night.shiftMs)],
    ["Idle (backlog empty, waiting for the next scout)", formatDuration(night.idleMs)],
  ];
}

function triageRows(night: Night, dash: (value: string) => string): [string, string][] {
  const { spend } = night;
  const { model, unknown } = spend.triageModes;
  if (spend.triageCalls > 0 && model === 0 && unknown === 0) {
    return [["Omega triage", `${plural(spend.triageCalls, "call")}, rule-based, $0, no model tokens`]];
  }
  return [
    ["Triage", dash(describeTriage(spend.triageModes))],
    ["Omega triage calls", dash(String(spend.triageCalls))],
    ["Omega (triage)", dash(`${formatUsd(spend.omegaMicros)} · ${tokens(spend.omegaTokens)}`)],
  ];
}

function receipt(night: Night): Section {
  const { spend } = night;
  const wait = sonarWaitMs(night.events, night.crashes, night.sessions);
  const waitSum = sonarWaitSumMs(night.events, night.crashes);
  const down = downtimeMs(night.crashes);
  const dash = (value: string): string => (night.events.length === 0 ? UNKNOWN : value);
  const rows: [string, string][] = [
    ...runRows(night),
    ...shiftRows(night),
    [
      night.stayed ? "Working time (crew runs, idle excluded)" : "Working time (sum of the crew runs)",
      night.workMs === undefined ? UNKNOWN : formatDuration(night.workMs),
    ],
    ["First event to last event (includes idle time between runs)", night.runtimeMs === undefined ? UNKNOWN : formatDuration(night.runtimeMs)],
    ["Down after a crash", dash(formatDuration(down))],
    ["Waiting on SonarQube (wall clock: at least one PR waiting)", dash(formatDuration(wait))],
    ["Waiting on SonarQube, summed over PRs", dash(formatDuration(waitSum))],
    ["Working vs waiting (time we were up)", timeSplit(night.workMs, wait)],
    ["Tirion runs", dash(String(spend.tirionRuns))],
    ...triageRows(night, dash),
    ["Tirion", dash(tirionSpend(spend))],
    ...unknownCostRows(night),
    ["Total spend", dash(totalSpend(night))],
  ];
  return {
    title: "Receipt",
    blocks: [{ kind: "table", head: ["What", "Value"], rows: rows.map(([label, value]) => [{ text: label }, { text: value }]) }],
  };
}

// ------------------------------------------------------------------ whole

/** The night-shift handover note: a headline and six sections, in the order of the spec. */
export function buildDocument(input: ReportInput): ReportDocument {
  const night = buildNight(input);
  return {
    date: input.date,
    ...(input.banner === undefined ? {} : { banner: input.banner }),
    headline: headline(night),
    sections: [needsYou(night), shipped(night), beforeAfter(night), broke(night), refused(night), receipt(night)],
  };
}
