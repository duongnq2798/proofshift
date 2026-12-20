import type { IssueView } from "./report-issues.js";
import type { SonarIssueOutcome } from "./report-outcomes.js";
import { prFactKey, UNKNOWN, type AnalysisFact, type IssueClosureFact, type ReportTarget, type SonarFacts } from "./report-types.js";

/**
 * What a merge did for its Sonar issue:
 * `fixed` (its analysis closed the issue), `not-closing` (merged before the closing merge, or while the issue is
 * still open), `redundant` (merged after the issue was closed), `no-op` (an empty diff) or `unknown`.
 */
export type VerdictKind = "fixed" | "not-closing" | "redundant" | "no-op" | "unknown";

export interface MergeVerdict {
  kind: VerdictKind;
  /** What the "Result" column says. */
  text: string;
  /** The merge whose analysis closed the issue, when it is among the issue's merges. */
  closer?: IssueView;
}

const OPEN_STATUSES = new Set(["OPEN", "CONFIRMED", "REOPENED"]);
const NOT_CLOSED = "did not close the Sonar issue";

const FIXED: MergeVerdict = { kind: "fixed", text: "fixed" };
const UNKNOWN_VERDICT: MergeVerdict = { kind: "unknown", text: UNKNOWN };
const NO_OP: MergeVerdict = { kind: "no-op", text: "no-op" };

const prName = (view: IssueView): string => (view.prNumber === undefined ? view.key : `#${view.prNumber}`);

/** Sonar writes `+0100`; `Date.parse` is only sure of `+01:00`. */
export function parseSonarDate(value: string | undefined): number {
  if (value === undefined) return Number.NaN;
  return Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

function sameSha(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined || a === "" || b === "") return false;
  return a.startsWith(b) || b.startsWith(a);
}

/** One merge of the issue, with what is known of it. */
interface Merge {
  view: IssueView;
  sha: string | undefined;
  /** The date of the analysis of its merge commit. NaN when unknown. */
  analysedAt: number;
  empty: boolean;
}

interface Context {
  closure: IssueClosureFact | undefined;
  closeAt: number;
  closer: Merge | undefined;
}

function toMerge(view: IssueView, facts: SonarFacts, analyses: readonly AnalysisFact[] | undefined): Merge {
  const pr = view.prNumber === undefined ? undefined : facts.prs[prFactKey(view.record?.target ?? UNKNOWN, view.prNumber)];
  const sha = pr?.mergeCommit;
  const hit = analyses?.find((analysis) => sameSha(analysis.revision, sha));
  return { view, sha, analysedAt: parseSonarDate(hit?.date), empty: pr?.changedFiles === 0 };
}

/** The analysis that closed the issue: the newest one at or before its `closeDate`. */
function closingAnalysis(analyses: readonly AnalysisFact[] | undefined, closeAt: number): AnalysisFact | undefined {
  const before = (analyses ?? []).filter((analysis) => parseSonarDate(analysis.date) <= closeAt);
  return before.sort((a, b) => parseSonarDate(b.date) - parseSonarDate(a.date))[0];
}

function notClosing(why: string): MergeVerdict {
  return { kind: "not-closing", text: `${NOT_CLOSED} (${why})` };
}

/** The issue is not CLOSED/FIXED: no merge closed it. */
function unclosedVerdict(closure: IssueClosureFact): MergeVerdict {
  if (OPEN_STATUSES.has(closure.status)) return notClosing("still open");
  if (closure.status === "CLOSED") return closure.resolution === undefined ? UNKNOWN_VERDICT : notClosing(`closed as ${closure.resolution}`);
  return notClosing(`status ${closure.status}`);
}

function closedVerdict(merge: Merge, context: Context): MergeVerdict {
  const { closer, closeAt } = context;
  if (Number.isNaN(closeAt) || Number.isNaN(merge.analysedAt)) return UNKNOWN_VERDICT;
  if (closer !== undefined && closer.view === merge.view) return { ...FIXED, closer: merge.view };
  const by = closer === undefined ? "by another analysis" : `by ${prName(closer.view)}`;
  const base = closer === undefined ? {} : { closer: closer.view };
  if (merge.analysedAt <= closeAt) return { kind: "not-closing", text: `${NOT_CLOSED} (closed later ${by})`, ...base };
  return { kind: "redundant", text: `redundant: the issue was already closed${closer === undefined ? "" : ` ${by}`}`, ...base };
}

function verdictOf(merge: Merge, context: Context): MergeVerdict {
  if (merge.empty) return NO_OP;
  const { closure } = context;
  if (closure === undefined) return UNKNOWN_VERDICT;
  if (closure.status !== "CLOSED" || closure.resolution !== "FIXED") return unclosedVerdict(closure);
  return closedVerdict(merge, context);
}

function contextOf(merges: readonly Merge[], closure: IssueClosureFact | undefined, analyses: readonly AnalysisFact[] | undefined): Context {
  const closeAt = parseSonarDate(closure?.closeDate);
  const analysis = Number.isNaN(closeAt) ? undefined : closingAnalysis(analyses, closeAt);
  const closer = merges.find((merge) => analysis !== undefined && sameSha(analysis.revision, merge.sha));
  return { closure, closeAt, closer };
}

function classifyIssue(item: SonarIssueOutcome, facts: SonarFacts, targets: readonly ReportTarget[]): [IssueView, MergeVerdict][] {
  const views = item.fix === undefined ? [] : [item.fix, ...item.duplicates];
  const record = views.find((view) => view.record !== undefined)?.record;
  const project = targets.find((target) => target.name === record?.target)?.sonarProject;
  const analyses = project === undefined ? undefined : facts.analyses[project];
  const merges = views.map((view) => toMerge(view, facts, analyses));
  const context = contextOf(merges, record === undefined ? undefined : facts.issues[record.sonarIssueKey], analyses);
  return merges.map((merge): [IssueView, MergeVerdict] => [merge.view, verdictOf(merge, context)]);
}

/**
 * What every merge did for its Sonar issue, from what SonarQube and GitHub said. The merge that closed an issue
 * is the one whose analysis is the newest at or before the issue's `closeDate`. Without facts every merge is `unknown`,
 * except an empty diff, which is a `no-op` whatever else applies.
 */
export function classifyMerges(
  outcomes: readonly SonarIssueOutcome[],
  facts: SonarFacts | undefined,
  targets: readonly ReportTarget[],
): Map<IssueView, MergeVerdict> {
  const empty: SonarFacts = { issues: {}, analyses: {}, prs: {} };
  return new Map(outcomes.flatMap((item) => classifyIssue(item, facts ?? empty, targets)));
}

export function countVerdicts(views: readonly IssueView[], verdicts: ReadonlyMap<IssueView, MergeVerdict>): Record<VerdictKind, number> {
  const counts: Record<VerdictKind, number> = { fixed: 0, "not-closing": 0, redundant: 0, "no-op": 0, unknown: 0 };
  for (const view of views) counts[verdicts.get(view)?.kind ?? "unknown"]++;
  return counts;
}
