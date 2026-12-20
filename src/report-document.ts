import { UNKNOWN_RUN_MICROS } from "./budget.js";
import { formatDuration } from "./crew-log.js";
import { formatClock, formatSpend, formatUsd, oneLine, plural, ReportLinks } from "./report-format.js";
import {
  buildIssueViews,
  describeIssue,
  failedConditions,
  outcomeOf,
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
  describeTriage,
  downtimeMs,
  findCrashes,
  permissionFails,
  sonarWaitMs,
  splitSessions,
  summarizeSpend,
  timeOf,
  usableEvents,
  type Crash,
  type Session,
  type Spend,
} from "./report-ledger.js";
import { collectMeasures } from "./report-measures.js";
import { UNKNOWN, type Block, type Cell, type Item, type ReportDocument, type ReportInput, type Section } from "./report-types.js";
import type { LedgerEvent } from "./store.js";

const MAX_NEEDS = 3;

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
  runtimeMs: number | undefined;
  merged: ShippedRow[];
  refused: Refusal[];
  open: IssueView[];
  input: ReportInput;
}

function buildNight(input: ReportInput): Night {
  const events = usableEvents(input.events);
  const views = buildIssueViews(input.records, events);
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
    merged: shippedRows(views, spend, links),
    refused: refusals(views),
    open: views.filter((view) => view.state !== "MERGED" && view.state !== "REFUSED"),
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

function headline(night: Night): string {
  const duration = night.runtimeMs === undefined ? UNKNOWN : formatDuration(night.runtimeMs);
  const parts = [
    `Night shift ${duration}`,
    `${count(night, night.merged.length)} fixed & merged`,
    `${count(night, night.refused.length)} refused`,
    ...(night.open.length > 0 ? [`${night.open.length} still open`] : []),
    crashPart(night),
    night.events.length === 0 ? UNKNOWN : totalSpend(night),
  ];
  return parts.join(" · ");
}

// ------------------------------------------------------------- needs you

function oddFailures(night: Night): Item[] {
  const seen = new Set<string>();
  return night.events
    .filter((event) => event.kind === "error")
    .filter((event) => !seen.has(`${event.key}`) && seen.add(`${event.key}`))
    .map((event) => {
      const view = night.views.find((item) => item.key === event.key);
      const where = view === undefined ? "" : ` on ${describeIssue(view)} (now ${view.state})`;
      const href = view === undefined ? undefined : issueHref(night, view);
      return { cell: { text: `Something failed oddly${where}: ${oneLine(event.detail)}`, ...link(href) } };
    });
}

/** A PR that is waiting, unless an error already brought its issue to the list. */
function waitingPrs(night: Night): Item[] {
  const failed = new Set(night.events.filter((event) => event.kind === "error").map((event) => event.key));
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
    .map(({ view, reason }) => ({
      cell: { text: `We refused ${describeIssue(view)}: ${reason}. It needs your decision.`, ...link(issueHref(night, view)) },
    }));
}

function needsYou(night: Night): Section {
  const all = [...oddFailures(night), ...waitingPrs(night), ...decisions(night)];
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
];

function shipped(night: Night): Section {
  if (night.merged.length === 0) {
    return { title: "What shipped", blocks: [{ kind: "p", cell: { text: night.known ? "We merged nothing." : UNKNOWN } }] };
  }
  const note =
    "Δ is the file's cognitive complexity in the PR analysis minus its value on the base branch. Unknown means Sonar gave us no number.";
  return {
    title: "What shipped",
    blocks: [
      { kind: "p", cell: { text: `We merged ${plural(night.merged.length, "PR")}.` } },
      { kind: "table", head: SHIPPED_HEAD, rows: night.merged.map((row) => row.cells) },
      { kind: "p", cell: { text: note } },
    ],
  };
}

// --------------------------------------------------------- before → after

function beforeAfter(night: Night): Section {
  const names = [...new Set([...night.input.targets.map((target) => target.name), ...night.views.map(targetOf)])]
    .filter((name) => name !== UNKNOWN);
  const measured = collectMeasures(night.events, names);
  if (measured.length === 0) {
    return { title: "Before → after", blocks: [{ kind: "p", cell: { text: `No Sonar measures in the ledger: ${UNKNOWN}.` } }] };
  }
  const blocks = measured.flatMap((target): Block[] => [
    { kind: "sub", title: target.target },
    {
      kind: "table",
      head: ["Measure", "Before", "After", "Change"],
      rows: target.rows.map((row): Cell[] => [row.metric, row.before, row.after, row.change].map((text) => ({ text }))),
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
  const end = view.state === "MERGED" ? "We fixed it and merged." : `Final outcome: ${outcomeOf(view)}.`;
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

function errorEntries(night: Night): Entry[] {
  return night.events
    .filter((event) => event.kind === "error")
    .map((event) => ({
      at: timeOf(event),
      time: clock(night, timeOf(event)),
      text: `Error from ${event.agent}${event.key === undefined ? "" : ` on ${event.key}`}: ${oneLine(event.detail)}`,
    }));
}

function unfinishedEntry(night: Night): Entry[] {
  const last = night.sessions.at(-1);
  if (last === undefined || last.ended) return [];
  const text = "The ledger ends without a finish entry. Either the crew was killed and not restarted, or it is still running.";
  return [{ at: last.last, time: clock(night, last.last), text }];
}

function broke(night: Night): Section {
  const entries = [
    ...night.crashes.flatMap((crash) => crashEntries(night, crash)),
    ...setbacks(night.views).map((item) => setbackEntry(night, item)),
    ...permissionEntries(night),
    ...requeueEntries(night),
    ...retirementEntries(night),
    ...errorEntries(night),
    ...unfinishedEntry(night),
  ].sort((a, b) => a.at - b.at);
  const title = "What broke, and what we did about it";
  if (entries.length === 0) {
    const text = night.known
      ? "Nothing broke tonight: the ledger shows no crash, failed gate, permission request or error."
      : UNKNOWN;
    return { title, blocks: [{ kind: "p", cell: { text } }] };
  }
  const items = entries.map((entry): Item => ({ time: entry.time, cell: { text: entry.text, ...link(entry.href) } }));
  return { title, blocks: [{ kind: "list", items, timeline: true }] };
}

// ---------------------------------------------------------------- refused

function refused(night: Night): Section {
  const title = "What we refused to touch";
  if (night.refused.length === 0) {
    return { title, blocks: [{ kind: "p", cell: { text: night.known ? "We refused nothing." : UNKNOWN } }] };
  }
  const items = night.refused.map(({ view, reason }): Item => ({
    cell: { text: `${view.key} · ${describeIssue(view)} — ${reason}`, ...link(issueHref(night, view)) },
  }));
  return {
    title,
    blocks: [
      { kind: "p", cell: { text: `We left ${plural(night.refused.length, "issue")} alone.` } },
      { kind: "list", items, timeline: false },
    ],
  };
}

// ---------------------------------------------------------------- receipt

function tokens(value: number | undefined): string {
  return value === undefined ? "tokens unknown" : `${value} tokens`;
}

function timeSplit(night: Night, waitMs: number): string {
  if (night.runtimeMs === undefined) return UNKNOWN;
  const active = night.runtimeMs - downtimeMs(night.crashes);
  if (active <= 0) return UNKNOWN;
  const working = Math.round(((active - waitMs) / active) * 100);
  return `${working}% working, ${100 - working}% waiting`;
}

/** Only when some Tirion run left no result file: how many, and what the budget assumed for them. */
function unknownCostRows(night: Night): [string, string][] {
  const runs = night.spend.tirionUnknownRuns;
  if (runs === 0) return [];
  const each = formatUsd(UNKNOWN_RUN_MICROS);
  return [["Runs with unknown cost", `${runs} (Tirion left no result file; the budget counted ${each} for each)`]];
}

function receipt(night: Night): Section {
  const { spend } = night;
  const wait = sonarWaitMs(night.events, night.crashes);
  const down = downtimeMs(night.crashes);
  const dash = (value: string): string => (night.events.length === 0 ? UNKNOWN : value);
  const rows: [string, string][] = [
    ["Total runtime", night.runtimeMs === undefined ? UNKNOWN : formatDuration(night.runtimeMs)],
    ["Down after a crash", dash(formatDuration(down))],
    ["Waiting on SonarQube", dash(formatDuration(wait))],
    ["Working vs waiting (time we were up)", night.runtimeMs === undefined ? UNKNOWN : timeSplit(night, wait)],
    ["Tirion runs", dash(String(spend.tirionRuns))],
    ["Triage", dash(describeTriage(spend.triageModes))],
    ["Omega triage calls", dash(String(spend.triageCalls))],
    ["Omega (triage)", dash(`${formatUsd(spend.omegaMicros)} · ${tokens(spend.omegaTokens)}`)],
    ["Tirion", dash(`${formatSpend(spend.tirionMicros, spend.tirionUnknownRuns)} · tokens unknown (Tirion reports USD only)`)],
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
