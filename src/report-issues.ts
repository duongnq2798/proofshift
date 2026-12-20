import { parseKeyValues } from "./ledger-format.js";
import { formatSpend, oneLine, ReportLinks } from "./report-format.js";
import { lastStates, timeOf, type Spend } from "./report-ledger.js";
import { UNKNOWN, type Cell } from "./report-types.js";
import { formatLocalIso, shortRule } from "./crew-log.js";
import type { IssueRecord } from "./state.js";
import type { LedgerEvent } from "./store.js";

/** One issue as the checkpoint and the ledger tell it. */
export interface IssueView {
  key: string;
  record: IssueRecord | undefined;
  /** The checkpoint's state; the last ledger transition when the checkpoint is missing. */
  state: string;
  prNumber: number | undefined;
  events: LedgerEvent[];
}

export function buildIssueViews(records: readonly IssueRecord[], events: readonly LedgerEvent[]): IssueView[] {
  const finals = lastStates(events);
  const keys = [...new Set([...records.map((record) => record.key), ...finals.keys()])];
  return keys.map((key) => {
    const record = records.find((item) => item.key === key);
    const own = events.filter((event) => event.key === key);
    return {
      key,
      record,
      state: record?.state ?? finals.get(key) ?? UNKNOWN,
      prNumber: record?.prNumber ?? prFromEvents(own),
      events: own,
    };
  });
}

function prFromEvents(events: readonly LedgerEvent[]): number | undefined {
  const value = events.findLast((event) => event.kind === "gate")?.detail;
  const pr = value === undefined ? undefined : parseKeyValues(value).get("pr");
  return pr === undefined ? undefined : Number(pr);
}

/** The ledger of the report's date holds this record's `→ MERGED` transition: the PR shipped that day. */
export function mergedInLedger(view: IssueView): boolean {
  return view.state === "MERGED" && view.events.some((event) => event.kind === "transition" && event.to === "MERGED");
}

/**
 * Which side of the report's date a merge outside its ledger falls on: the day of the record's `→ MERGED` history entry,
 * read at the report's offset like the ledger folder's name. A merge with no dated entry counts as earlier.
 */
export function mergeSide(view: IssueView, date: string, offsetMinutes: number): "earlier" | "later" {
  const at = view.record?.history.findLast((entry) => entry.to === "MERGED")?.at;
  if (at === undefined || Number.isNaN(Date.parse(at))) return "earlier";
  const day = formatLocalIso(new Date(at), offsetMinutes).slice(0, date.length);
  return day > date ? "later" : "earlier";
}

export function ruleOf(view: IssueView): string {
  return view.record === undefined ? UNKNOWN : shortRule(view.record.rule);
}

export function fileOf(view: IssueView): string {
  return view.record?.filePath ?? UNKNOWN;
}

/** `S2871 in src/a.ts`, or what is known of it. */
export function describeIssue(view: IssueView): string {
  return `${ruleOf(view)} in ${fileOf(view)}`;
}

export function targetOf(view: IssueView): string {
  return view.record?.target ?? UNKNOWN;
}

function finishedAt(view: IssueView): number {
  const last = view.events.findLast((event) => event.kind === "transition");
  return last === undefined ? Number.MAX_SAFE_INTEGER : timeOf(last);
}

export function byFinish(views: readonly IssueView[]): IssueView[] {
  return [...views].sort((a, b) => finishedAt(a) - finishedAt(b) || a.key.localeCompare(b.key));
}

// ------------------------------------------------------------ what shipped

export interface ShippedRow {
  view: IssueView;
  cells: Cell[];
}

function lastDetail(view: IssueView, kind: string): Map<string, string> | undefined {
  const event = view.events.findLast((item) => item.kind === kind);
  return event === undefined ? undefined : parseKeyValues(event.detail);
}

function formatComplexity(view: IssueView): string {
  const values = lastDetail(view, "complexity");
  const [base, head] = [Number(values?.get("base")), Number(values?.get("head"))];
  if (values === undefined || Number.isNaN(base) || Number.isNaN(head)) return UNKNOWN;
  const delta = head - base;
  return `${base} → ${head} (${delta > 0 ? "+" : ""}${delta})`;
}

function formatSonarGate(view: IssueView): string {
  const verdicts = view.events.filter((event) => event.kind === "gate").map((event) => parseKeyValues(event.detail).get("status"));
  const last = verdicts.at(-1);
  if (last === undefined) return UNKNOWN;
  const failed = verdicts.filter((status) => status === "ERROR").length;
  const word = last === "OK" ? "passed" : "failed";
  return failed > 0 && last === "OK" ? `passed (after ${failed} failed)` : word;
}

function formatBehaviorGate(view: IssueView): string {
  const event = view.events.findLast((item) => item.kind === "verify");
  if (event === undefined) return UNKNOWN;
  if (event.detail.startsWith("error")) return "could not run";
  if (!event.detail.startsWith("pass")) return "fail";
  const defects = parseKeyValues(event.detail).get("defects");
  return defects === undefined ? "pass" : `pass, no-regression ${defects.replace("->", " → ")} defects`;
}

function formatAttempts(view: IssueView): string {
  const history = view.record?.history ?? [];
  if (history.length === 0) return UNKNOWN;
  return String(history.filter((entry) => entry.to === "TIRION_RUNNING" && entry.from !== "TIRION_RUNNING").length);
}

function formatCost(view: IssueView, spend: Spend): string {
  const entry = spend.perKey.get(view.key);
  return entry === undefined ? UNKNOWN : formatSpend(entry.micros, entry.unknownRuns);
}

/** `result` says what each merge amounted to: a fix, or a duplicate of an earlier merge. */
export function shippedRows(
  views: readonly IssueView[],
  spend: Spend,
  links: ReportLinks,
  result: (view: IssueView) => string,
): ShippedRow[] {
  return byFinish(views.filter((view) => view.state === "MERGED")).map((view) => {
    const href = view.prNumber === undefined ? undefined : links.pr(targetOf(view), view.prNumber);
    const pr: Cell = { text: view.prNumber === undefined ? UNKNOWN : `#${view.prNumber}`, ...(href === undefined ? {} : { href }) };
    const plain = (text: string): Cell => ({ text });
    return {
      view,
      cells: [
        pr,
        plain(ruleOf(view)),
        plain(fileOf(view)),
        plain(formatComplexity(view)),
        plain(formatSonarGate(view)),
        plain(formatBehaviorGate(view)),
        plain(formatAttempts(view)),
        plain(formatCost(view, spend)),
        plain(result(view)),
      ],
    };
  });
}

// --------------------------------------------------------------- setbacks

export interface Setback {
  at: number;
  view: IssueView;
  kind: "gate" | "verify";
  note: string;
}

/** Every attempt that failed local verification or the Sonar gate, with what became of the issue. */
export function setbacks(views: readonly IssueView[]): Setback[] {
  const found = views.flatMap((view) =>
    view.events.flatMap((event): Setback[] => {
      if (event.kind !== "transition") return [];
      if (event.to === "GATE_FAILED") return [{ at: timeOf(event), view, kind: "gate", note: oneLine(event.detail) }];
      if (event.to === "LOCAL_VERIFY_FAILED") return [{ at: timeOf(event), view, kind: "verify", note: oneLine(event.detail) }];
      return [];
    }),
  );
  return found.sort((a, b) => a.at - b.at);
}

/** What the gate said was wrong, from the gate event that precedes the failure. */
export function failedConditions(view: IssueView, at: number): string {
  const gate = view.events.findLast((event) => event.kind === "gate" && timeOf(event) <= at);
  const failed = gate === undefined ? undefined : parseKeyValues(gate.detail).get("failed");
  return failed === undefined || failed === "none" ? "" : failed.replaceAll(",", ", ");
}

export function outcomeOf(view: IssueView): string {
  if (view.state === "MERGED") return "merged";
  if (view.state === "REFUSED") return "refused";
  return `still ${view.state}`;
}

// --------------------------------------------------------------- refusals

export interface Refusal {
  view: IssueView;
  reason: string;
  /** False for a refusal that is policy (`refuse_paths`) or Triage's own skip: nobody has to decide. */
  needsDecision: boolean;
}

function lastFailureNote(view: IssueView): string | undefined {
  const entry = view.record?.history.findLast((item) => item.to === "LOCAL_VERIFY_FAILED" || item.to === "GATE_FAILED");
  return entry === undefined ? undefined : oneLine(entry.note);
}

function refusedReason(view: IssueView): string | undefined {
  const fromRecord = view.record?.refusedReason;
  if (fromRecord !== undefined) return fromRecord;
  return view.events.findLast((event) => event.kind === "transition" && event.to === "REFUSED")?.detail;
}

function explain(reason: string, view: IssueView): string {
  const prefixes: [string, string][] = [
    ["needs_human:", "needs a human"],
    ["skip:", "Triage skipped it"],
    ["out-of-scope changes:", "the diff touched files outside the issue's scope"],
  ];
  if (reason === "refuse_paths") return "the file matches refuse_paths in the config";
  for (const [prefix, label] of prefixes) if (reason.startsWith(prefix)) return `${label}:${reason.slice(prefix.length)}`;
  if (reason !== "retries exhausted") return reason;
  const note = lastFailureNote(view);
  if (note === undefined) return reason;
  return note.startsWith("behavior gate failed") ? `behavior regression, retries exhausted (${note})` : `retries exhausted (${note})`;
}

// ------------------------------------------------------------ retirements

/** A record the crew retired instead of finishing: a newer record or a merged PR made it redundant. */
export interface Retirement {
  at: number;
  view: IssueView;
  reason: string;
  /** It had a PR, and the crew closed it. */
  closedPr: boolean;
  /** The reason is "superseded by <key>": the same Sonar issue was queued again under a new key. */
  duplicate: boolean;
}

function retiredEvent(view: IssueView): LedgerEvent | undefined {
  return view.events.findLast((event) => event.kind === "superseded");
}

export function isRetired(view: IssueView): boolean {
  return retiredEvent(view) !== undefined;
}

/** Every record with a `superseded` event, in the order it was retired. */
export function retirements(views: readonly IssueView[]): Retirement[] {
  return views
    .flatMap((view): Retirement[] => {
      const event = retiredEvent(view);
      if (event === undefined) return [];
      const reason = oneLine(event.detail);
      const duplicate = reason.startsWith("superseded by ");
      return [{ at: timeOf(event), view, reason, closedPr: view.prNumber !== undefined, duplicate }];
    })
    .sort((a, b) => a.at - b.at);
}

export function refusals(views: readonly IssueView[]): Refusal[] {
  return byFinish(views.filter((view) => view.state === "REFUSED" && !isRetired(view))).map((view) => {
    const raw = refusedReason(view) ?? UNKNOWN;
    const policy = raw === "refuse_paths" || raw.startsWith("skip:");
    return { view, reason: oneLine(explain(raw, view)), needsDecision: !policy };
  });
}
