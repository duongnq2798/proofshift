import { oneLine } from "./report-format.js";
import { isUnknownTirionCost, timeOf } from "./report-ledger.js";
import { isRetired, outcomeOf, refusals, type IssueView, type Refusal } from "./report-issues.js";
import { RETRIES_EXHAUSTED } from "./state.js";

/**
 * What became of one Sonar issue, whatever keys it was queued under:
 * fixed (a merged PR), refused (nobody has fixed it), still open (work unfinished) or resolved upstream
 * (every record was retired and none merged: SonarQube stopped listing it without a fix of ours).
 */
export type Outcome = "fixed" | "refused" | "open" | "resolved";

export interface SonarIssueOutcome {
  /** The Sonar issue key, or the record key when no checkpoint names the issue. */
  id: string;
  /** Every record of the issue, oldest first. */
  views: IssueView[];
  outcome: Outcome;
  /** The merge that fixed it: the first one. */
  fix?: IssueView;
  /** Later merges of the same issue: they changed nothing. */
  duplicates: IssueView[];
  /** The refusal that stands, for a refused issue. */
  refusal?: Refusal;
  /** Records that Sonar listed under another issue key, joined here by rule and file (see `rekey`). */
  rekeyed: IssueView[];
}

const NEVER = Number.MAX_SAFE_INTEGER;

/** Work on a record: from its `queued` event to its last transition. Reconcile notes on a restart are not work. */
const WORK = new Set(["queued", "transition"]);

function workTimes(view: IssueView): number[] {
  return view.events.filter((event) => WORK.has(event.kind)).map(timeOf).filter(Number.isFinite);
}

function firstEventAt(view: IssueView): number {
  const times = workTimes(view);
  return times.length === 0 ? NEVER : Math.min(...times);
}

function lastEventAt(view: IssueView): number {
  const times = workTimes(view);
  return times.length === 0 ? 0 : Math.max(...times);
}

function mergedAt(view: IssueView): number {
  const merge = view.events.findLast((event) => event.kind === "transition" && event.to === "MERGED");
  return merge === undefined ? NEVER : timeOf(merge);
}

const isDone = (view: IssueView): boolean => view.state === "MERGED" || view.state === "REFUSED";

/** A record that was refused after its attempts failed, before any PR: nothing of it reached GitHub. */
function failedAttempt(view: IssueView): boolean {
  return view.state === "REFUSED" && view.prNumber === undefined && view.record?.refusedReason === RETRIES_EXHAUSTED && !isRetired(view);
}

function sameCode(a: IssueView, b: IssueView): boolean {
  const [x, y] = [a.record, b.record];
  return x !== undefined && y !== undefined && x.target === y.target && x.rule === y.rule && x.filePath === y.filePath;
}

function startOf(views: readonly IssueView[]): number {
  return Math.min(...views.map(firstEventAt));
}

function hasMerge(views: readonly IssueView[]): boolean {
  return views.some((view) => view.state === "MERGED");
}

function groupByIssueKey(views: readonly IssueView[]): Map<string, IssueView[]> {
  const groups = new Map<string, IssueView[]>();
  for (const view of views) {
    const id = view.record?.sonarIssueKey ?? view.key;
    groups.set(id, [...(groups.get(id) ?? []), view]);
  }
  return groups;
}

/**
 * Sonar can hand an issue a new key (the real night: `71c92f021a` and `58c22dfedd` are both S2871 in src/git.ts,
 * under two keys). A group whose every record was refused after failed attempts, with no PR, belongs to the
 * first later group of the same target, rule and file that merged a fix. A refusal that is a decision
 * (`needs_human`, policy) is never joined: it stands until somebody decides.
 */
function rekey(groups: Map<string, IssueView[]>): Map<string, IssueView[]> {
  const result = new Map(groups);
  for (const [id, views] of groups) {
    if (!views.every(failedAttempt)) continue;
    const end = Math.max(...views.map(lastEventAt));
    const later = [...result]
      .filter(([otherId, others]) => otherId !== id && hasMerge(others) && others.some((o) => views.some((v) => sameCode(v, o))))
      .filter(([, others]) => startOf(others) > end)
      .sort(([, a], [, b]) => startOf(a) - startOf(b));
    const target = later[0];
    if (target === undefined) continue;
    result.set(target[0], [...views, ...target[1]]);
    result.delete(id);
  }
  return result;
}

function oldestFirst(views: readonly IssueView[]): IssueView[] {
  return [...views].sort((a, b) => firstEventAt(a) - firstEventAt(b) || a.key.localeCompare(b.key));
}

function settle(id: string, group: readonly IssueView[], rekeyed: readonly IssueView[]): SonarIssueOutcome {
  const views = oldestFirst(group);
  const merged = views.filter((view) => view.state === "MERGED").sort((a, b) => mergedAt(a) - mergedAt(b));
  const [fix, ...duplicates] = merged;
  const standing = refusals(views).at(-1);
  const base = { id, views, duplicates, rekeyed: [...rekeyed] };
  if (fix !== undefined) return { ...base, outcome: "fixed", fix };
  if (!views.every(isDone)) return { ...base, outcome: "open" };
  if (standing !== undefined) return { ...base, outcome: "refused", refusal: standing };
  return { ...base, outcome: "resolved" };
}

/** One outcome per Sonar issue, in the order the issues were first seen. */
export function outcomesByIssue(views: readonly IssueView[]): SonarIssueOutcome[] {
  const original = groupByIssueKey(views);
  const joined = rekey(original);
  return [...joined]
    .map(([id, group]) => {
      const own = new Set(original.get(id)?.map((view) => view.key));
      return settle(id, group, group.filter((view) => !own.has(view.key)));
    })
    .sort((a, b) => firstEventAt(a.views[0] as IssueView) - firstEventAt(b.views[0] as IssueView));
}

export function countOutcomes(outcomes: readonly SonarIssueOutcome[]): Record<Outcome, number> {
  const counts: Record<Outcome, number> = { fixed: 0, refused: 0, open: 0, resolved: 0 };
  for (const item of outcomes) counts[item.outcome]++;
  return counts;
}

export function outcomeOfView(outcomes: readonly SonarIssueOutcome[], view: IssueView): SonarIssueOutcome | undefined {
  return outcomes.find((item) => item.views.includes(view));
}

const prName = (view: IssueView): string => (view.prNumber === undefined ? view.key : `#${view.prNumber}`);

/** `duplicate of #3 (no-op)` for a merge after the issue's first fix; `fixed` for the fix itself. */
export function mergeResult(outcomes: readonly SonarIssueOutcome[], view: IssueView): string {
  const item = outcomeOfView(outcomes, view);
  if (item?.fix === undefined || item.fix === view) return "fixed";
  return `duplicate of ${prName(item.fix)} (no-op)`;
}

/** Every attempt of this record logged an unknown cost: Tirion's result file was missing (before the P12a fix). */
export function refusedByPipelineBug(view: IssueView): boolean {
  const runs = view.events.filter((event) => event.kind === "tirion");
  return runs.length > 0 && runs.every((event) => isUnknownTirionCost(event.detail));
}

const PIPELINE_BUG = "by a pipeline bug (Tirion's result file was missing, before the P12a fix)";

/** What became of the issue, said for one of its records, for the sentence that follows an attempt's failure. */
export function fateOf(outcomes: readonly SonarIssueOutcome[], view: IssueView): string {
  const item = outcomeOfView(outcomes, view);
  const fix = item?.fix;
  if (view.state === "MERGED") return fix === view || fix === undefined ? "We fixed it and merged." : `Merged as a no-op: duplicate of ${prName(fix)}.`;
  if (fix === undefined) return `Final outcome: ${outcomeOf(view)}.`;
  if (failedAttempt(view)) return `Attempt refused${refusedByPipelineBug(view) ? ` ${PIPELINE_BUG}` : ""}; the issue was fixed later in ${prName(fix)}.`;
  return `This record was ${outcomeOf(view)}; the issue was fixed in ${prName(fix)}.`;
}

/** The decision a person has to take, in a few words: `PATH handling in verify.ts` for a rule that names a topic. */
export function decisionTopic(refusal: Refusal): string {
  const prefix = "needs a human:";
  if (!refusal.reason.startsWith(prefix)) return oneLine(refusal.reason);
  const reason = refusal.reason.slice(prefix.length).trim();
  const topic = /\(([A-Za-z_]+)\)/.exec(reason)?.[1];
  const file = refusal.view.record?.filePath.split("/").at(-1);
  return topic === undefined || file === undefined ? oneLine(reason) : `${topic} handling in ${file}`;
}
