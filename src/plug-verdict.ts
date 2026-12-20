import type { LedgerEvent } from "./store.js";

/** The states `--at` accepts: the points of an issue's life where a crash hurts most. */
export const KILL_STATES = ["TIRION_RUNNING", "LOCAL_VERIFIED", "PR_OPEN", "SONAR_PENDING"] as const;
export type KillState = (typeof KILL_STATES)[number];

const TERMINAL = ["MERGED", "REFUSED"];
/** An issue in one of these states already has its fix: Tirion must not be called for it again. */
const FIX_DONE = ["LOCAL_VERIFIED", "PR_OPEN", "SONAR_PENDING", "GATE_PASSED", "MERGED"];
const BRANCH_KEY = /^(?:refs\/heads\/)?proofshift\/([A-Za-z0-9]+)/;

// ------------------------------------------------------------ snapshots

export interface PrSnapshot {
  number: number;
  branch: string;
  state: string;
}

export interface CommitSnapshot {
  sha: string;
  key: string;
  attempt: number | undefined;
  /** The `Sonar-Issue` trailer: which Sonar issue the commit fixes. */
  sonarIssue?: string;
  /** The first line of the commit message. A squash merge ends it with `(#N)`. */
  subject?: string;
  /** The commit was found on the base branch (not on a `proofshift/*` branch). */
  onBase?: boolean;
}

/** What exists in git and on GitHub at one moment. */
export interface Snapshot {
  localBranches: string[];
  remoteBranches: string[];
  prs: PrSnapshot[];
  commits: CommitSnapshot[];
}

export function emptySnapshot(): Snapshot {
  return { localBranches: [], remoteBranches: [], prs: [], commits: [] };
}

// --------------------------------------------------------------- ledger

export interface ParsedLedger {
  events: LedgerEvent[];
  /** Complete (newline-terminated) lines that are not JSON objects. */
  badLines: string[];
  /** The text after the last newline was not valid JSON: a write the kill cut short. */
  tornTail: boolean;
}

function parseEvent(line: string): LedgerEvent | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as LedgerEvent) : undefined;
  } catch {
    return undefined;
  }
}

export function parseLedgerText(text: string): ParsedLedger {
  const lines = text.split("\n");
  const tail = lines.pop() ?? "";
  const events: LedgerEvent[] = [];
  const badLines: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") continue;
    const event = parseEvent(line);
    if (event === undefined) badLines.push(line);
    else events.push(event);
  }
  const tailEvent = tail.trim() === "" ? undefined : parseEvent(tail);
  if (tailEvent !== undefined) events.push(tailEvent);
  return { events, badLines, tornTail: tail.trim() !== "" && tailEvent === undefined };
}

// -------------------------------------------------------------- verdict

export interface Check {
  name: string;
  ok: boolean;
  details: string[];
}

export interface ReconcileNote {
  key: string;
  decision: string;
  ts: string;
}

export interface VerdictInput {
  /** How many issues the run had to bring to MERGED or REFUSED. */
  issues: number;
  /** The issue that was in flight when the plug was pulled. */
  flightKey: string;
  /** The ledger text of this run at the moment after the kill. */
  preKillLedger: string;
  /** The ledger text of this run at the end. */
  finalLedger: string;
  finalSnapshot: Snapshot;
}

export interface Verdict {
  checks: Check[];
  pass: boolean;
  /** The last state each issue had in the ledger when the plug was pulled. */
  stateAtKill: Record<string, string>;
  /** What the restarted crew decided about each saved issue. */
  reconciles: ReconcileNote[];
  /** Issues that reached MERGED or REFUSED, in ledger order. */
  terminal: string[];
}

function isTransition(event: LedgerEvent): event is LedgerEvent & { to: string } {
  return event.kind === "transition" && typeof event.to === "string";
}

function lastStates(events: readonly LedgerEvent[]): Record<string, string> {
  const states: Record<string, string> = {};
  for (const event of events) {
    if (event.key !== undefined && isTransition(event)) states[event.key] = event.to;
  }
  return states;
}

/** The issues that reached MERGED or REFUSED, in ledger order. */
export function terminalKeys(events: readonly LedgerEvent[]): string[] {
  const keys: string[] = [];
  for (const event of events) {
    if (event.key !== undefined && isTransition(event) && TERMINAL.includes(event.to) && !keys.includes(event.key)) {
      keys.push(event.key);
    }
  }
  return keys;
}

function keyOfBranch(branch: string): string | undefined {
  return BRANCH_KEY.exec(branch)?.[1];
}

function group<T>(items: readonly T[], keyOf: (item: T) => string | undefined): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key !== undefined) groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

function duplicateBranches(snapshot: Snapshot): string[] {
  const names = [...new Set([...snapshot.localBranches, ...snapshot.remoteBranches])];
  return [...group(names, keyOfBranch)]
    .filter(([, branches]) => branches.length > 1)
    .map(([key, branches]) => `${key}: ${branches.length} branches (${branches.join(", ")})`);
}

function duplicatePrs(snapshot: Snapshot): string[] {
  return [...group(snapshot.prs, (pr) => keyOfBranch(pr.branch))]
    .filter(([, prs]) => prs.length > 1)
    .map(([key, prs]) => `${key}: ${prs.length} PRs (${prs.map((pr) => `#${pr.number}`).join(", ")})`);
}

/** The keys of the records the crew retired: a `superseded` event names the record. */
function supersededKeys(events: readonly LedgerEvent[]): Set<string> {
  const keys = events.filter((event) => event.kind === "superseded").flatMap((event) => (event.key === undefined ? [] : [event.key]));
  return new Set(keys);
}

/** One Sonar issue, more than one PR that is not closed as superseded: two live attempts at the same issue. */
function duplicateIssuePrs(snapshot: Snapshot, superseded: ReadonlySet<string>): string[] {
  const issueOfKey = new Map(snapshot.commits.flatMap((commit) => (commit.sonarIssue === undefined ? [] : [[commit.key, commit.sonarIssue] as const])));
  const live = snapshot.prs.filter((pr) => {
    const key = keyOfBranch(pr.branch);
    return !(pr.state === "CLOSED" && key !== undefined && superseded.has(key));
  });
  return [...group(live, (pr) => issueOfKey.get(keyOfBranch(pr.branch) ?? ""))]
    .filter(([, prs]) => prs.length > 1)
    .map(([issue, prs]) => `Sonar issue ${issue}: ${prs.length} PRs not closed as superseded (${prs.map((pr) => `#${pr.number}`).join(", ")})`);
}

const SQUASH_SUBJECT = /\(#(\d+)\)$/;

/**
 * GitHub's squash merge copies the PR commit's message, trailers included, onto the base branch with `(#N)` at the
 * end of the subject. That commit is the merge of the attempt, not a second attempt.
 */
function isSquashMergeOfKeyPr(commit: CommitSnapshot, prs: readonly PrSnapshot[]): boolean {
  if (commit.onBase !== true) return false;
  const number = SQUASH_SUBJECT.exec((commit.subject ?? "").trim())?.[1];
  if (number === undefined) return false;
  return prs.some((pr) => pr.number === Number(number) && pr.state === "MERGED" && keyOfBranch(pr.branch) === commit.key);
}

function duplicateCommits(snapshot: Snapshot): string[] {
  const attempts = snapshot.commits.filter((commit) => !isSquashMergeOfKeyPr(commit, snapshot.prs));
  const byAttempt = group(attempts, (commit) => `${commit.key}/attempt ${commit.attempt ?? "?"}`);
  return [...byAttempt]
    .filter(([, commits]) => new Set(commits.map((commit) => commit.sha)).size > 1)
    .map(([label, commits]) => `${label}: ${commits.length} commits (${commits.map((c) => c.sha.slice(0, 8)).join(", ")})`);
}

function isFixStep(event: LedgerEvent): boolean {
  return event.kind === "step" && event.detail.startsWith("fix ");
}

/** Fix work (a Tirion call, or the fix step) after the restart for an issue that already had its fix. */
function repeatedFixWork(pre: readonly LedgerEvent[], post: readonly LedgerEvent[]): string[] {
  const fixed = Object.entries(lastStates(pre))
    .filter(([, state]) => FIX_DONE.includes(state))
    .map(([key]) => key);
  const retrying = new Set<string>();
  const repeats: string[] = [];
  for (const event of post) {
    const { key } = event;
    if (key === undefined || !fixed.includes(key)) continue;
    if (isTransition(event) && event.to === "TIRION_RUNNING") retrying.add(key);
    else if (!retrying.has(key) && (event.kind === "tirion" || isFixStep(event))) {
      repeats.push(`${key}: ${event.kind === "tirion" ? "sent to Tirion again" : "fix step ran again"} at ${event.ts}`);
    }
  }
  return repeats;
}

function noDuplicateWork(input: VerdictInput, pre: ParsedLedger, post: ParsedLedger): Check {
  const problems = [
    ...duplicateBranches(input.finalSnapshot),
    ...duplicatePrs(input.finalSnapshot),
    ...duplicateIssuePrs(input.finalSnapshot, supersededKeys([...pre.events, ...post.events])),
    ...duplicateCommits(input.finalSnapshot),
    ...repeatedFixWork(pre.events, post.events),
  ];
  return {
    name: "No duplicate work",
    ok: problems.length === 0,
    details:
      problems.length > 0
        ? problems
        : ["one branch, at most one PR and one commit per attempt for every ProofShift-Key; at most one live PR per Sonar issue; no repeated Tirion call for a fixed issue"],
  };
}

function resumedNotRestarted(input: VerdictInput, post: readonly LedgerEvent[]): Check {
  const name = "Resumed, not restarted";
  const own = post.filter((event) => event.key === input.flightKey);
  const first = own[0];
  if (first === undefined) return { name, ok: false, details: [`no event for ${input.flightKey} after the restart`] };
  const restarted = own.some((event) => isTransition(event) && event.from === "QUEUED" && event.to === "WORKTREE_READY");
  const reconciled = first.kind === "reconcile";
  const ok = reconciled && !restarted;
  const how = reconciled ? "a reconcile decision" : `${first.kind} (${first.detail})`;
  const details = [`${input.flightKey}: the first event after the restart is ${how}`];
  if (restarted) details.push("it went QUEUED → WORKTREE_READY again");
  return { name, ok, details };
}

function ledgerIntact(input: VerdictInput, pre: ParsedLedger, post: ParsedLedger): Check {
  const problems: string[] = [];
  if (!input.finalLedger.startsWith(input.preKillLedger)) problems.push("the ledger was rewritten: it is not append-only");
  problems.push(...pre.badLines.map((line) => `unparseable line before the kill: ${line.slice(0, 80)}`));
  problems.push(...post.badLines.map((line) => `unparseable line after the restart: ${line.slice(0, 80)}`));
  if (post.tornTail) problems.push("the last line of the finished ledger is torn");
  const torn = pre.tornTail ? "; one torn line at the kill point (allowed)" : "";
  const events = pre.events.length + post.events.length;
  return {
    name: "Ledger intact",
    ok: problems.length === 0,
    details: problems.length > 0 ? problems : [`${events} events, every line parses${torn}`],
  };
}

function reachedTerminal(input: VerdictInput, terminal: readonly string[]): Check {
  return {
    name: "Issues finished",
    ok: terminal.length >= input.issues,
    details: [`${terminal.length} of ${input.issues} issues reached MERGED or REFUSED (${terminal.join(", ") || "none"})`],
  };
}

function reconcileNotes(post: readonly LedgerEvent[]): ReconcileNote[] {
  return post
    .filter((event) => event.kind === "reconcile" && event.key !== undefined)
    .map((event) => ({ key: event.key ?? "", decision: event.detail, ts: event.ts }));
}

/** Pure: judges one pull-the-plug run from its ledger and what git and GitHub hold at the end. */
export function judge(input: VerdictInput): Verdict {
  const pre = parseLedgerText(input.preKillLedger);
  const rest = input.finalLedger.startsWith(input.preKillLedger)
    ? input.finalLedger.slice(input.preKillLedger.length)
    : input.finalLedger;
  const post = parseLedgerText(rest);
  const terminal = terminalKeys([...pre.events, ...post.events]);
  const checks = [
    noDuplicateWork(input, pre, post),
    resumedNotRestarted(input, post.events),
    ledgerIntact(input, pre, post),
    reachedTerminal(input, terminal),
  ];
  return {
    checks,
    pass: checks.every((check) => check.ok),
    stateAtKill: lastStates(pre.events),
    reconciles: reconcileNotes(post.events),
    terminal,
  };
}

/** The verdict as a plain-text table (the console and the report share it). */
export function verdictRows(verdict: Verdict): string[] {
  return verdict.checks.map((check) => `${check.ok ? "PASS" : "FAIL"}  ${check.name}: ${check.details.join("; ")}`);
}
