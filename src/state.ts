export const ISSUE_STATES = [
  "QUEUED",
  "WORKTREE_READY",
  "TIRION_RUNNING",
  "LOCAL_VERIFIED",
  "LOCAL_VERIFY_FAILED",
  "PR_OPEN",
  "SONAR_PENDING",
  "GATE_PASSED",
  "GATE_FAILED",
  "MERGED",
  "REFUSED",
] as const;

export type IssueState = (typeof ISSUE_STATES)[number];

export interface HistoryEntry {
  at: string;
  from: IssueState;
  to: IssueState;
  note: string;
}

export interface IssueRecord {
  key: string;
  target: string;
  sonarIssueKey: string;
  rule: string;
  severity: string;
  filePath: string;
  line: number;
  baseSha: string;
  state: IssueState;
  /** Tirion attempts that counted (crash-recovery resumes do not count). */
  attempt: number;
  /** `ps-<key>` */
  tirionSessionId: string;
  branch: string;
  prNumber?: number;
  headSha?: string;
  refusedReason?: string;
  history: HistoryEntry[];
}

export const TERMINAL_STATES: readonly IssueState[] = ["MERGED", "REFUSED"];

export const ALLOWED_TRANSITIONS: Readonly<Record<IssueState, readonly IssueState[]>> = {
  QUEUED: ["WORKTREE_READY", "REFUSED"],
  WORKTREE_READY: ["TIRION_RUNNING", "REFUSED"],
  TIRION_RUNNING: ["LOCAL_VERIFIED", "LOCAL_VERIFY_FAILED", "REFUSED", "TIRION_RUNNING"],
  LOCAL_VERIFY_FAILED: ["TIRION_RUNNING", "REFUSED"],
  // REFUSED is reachable from every later state too: reconcile refuses a PR that someone closed,
  // and the gate poll refuses on timeout.
  LOCAL_VERIFIED: ["PR_OPEN", "REFUSED"],
  PR_OPEN: ["SONAR_PENDING", "REFUSED"],
  // SONAR_PENDING -> LOCAL_VERIFIED: the gate failed on a stale base; the branch is rebased, not retried.
  SONAR_PENDING: ["GATE_PASSED", "GATE_FAILED", "LOCAL_VERIFIED", "SONAR_PENDING", "REFUSED"],
  GATE_FAILED: ["TIRION_RUNNING", "REFUSED"],
  GATE_PASSED: ["MERGED", "LOCAL_VERIFIED", "REFUSED"],
  MERGED: [],
  REFUSED: [],
};

/**
 * Edges only an operator may take (`crew requeue`). `transition` never follows them, so the automatic
 * workflow cannot leave REFUSED; `requeue` is the only way out.
 */
export const OPERATOR_TRANSITIONS: Readonly<Partial<Record<IssueState, readonly IssueState[]>>> = {
  REFUSED: ["QUEUED"],
};

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: IssueState,
    readonly to: IssueState,
  ) {
    super(`illegal transition ${from} -> ${to}`);
    this.name = "IllegalTransitionError";
  }
}

export function isTerminal(state: IssueState): boolean {
  return TERMINAL_STATES.includes(state);
}

export function canTransition(from: IssueState, to: IssueState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/**
 * A Tirion attempt counts when it ends in a failure: the run fails local
 * verification, or its PR fails the Sonar gate. A resume never counts.
 */
function countsAsAttempt(from: IssueState, to: IssueState): boolean {
  return (
    (from === "TIRION_RUNNING" && to === "LOCAL_VERIFY_FAILED") ||
    (from === "SONAR_PENDING" && to === "GATE_FAILED")
  );
}

/** Pure: returns a new record, never mutates the input. */
export function transition(
  record: IssueRecord,
  to: IssueState,
  note: string,
  now: Date,
): IssueRecord {
  const from = record.state;
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
  const next: IssueRecord = {
    ...record,
    state: to,
    attempt: record.attempt + (countsAsAttempt(from, to) ? 1 : 0),
    history: [...record.history, { at: now.toISOString(), from, to, note }],
  };
  if (to === "REFUSED") next.refusedReason = note;
  return next;
}

/**
 * Pure, operator only: REFUSED → QUEUED with `attempt` back at 0 and the PR and refusal details cleared.
 * Throws `IllegalTransitionError` for any other state.
 */
export function requeue(record: IssueRecord, reason: string, now: Date): IssueRecord {
  const { from, to } = { from: record.state, to: "QUEUED" as const };
  if (!OPERATOR_TRANSITIONS[from]?.includes(to)) throw new IllegalTransitionError(from, to);
  const next: IssueRecord = {
    ...record,
    state: to,
    attempt: 0,
    history: [...record.history, { at: now.toISOString(), from, to, note: `requeued by operator: ${reason}` }],
  };
  delete next.prNumber;
  delete next.headSha;
  delete next.refusedReason;
  return next;
}

export type FailureDecision =
  | { to: "TIRION_RUNNING" }
  | { to: "REFUSED"; reason: string };

export const RETRIES_EXHAUSTED = "retries exhausted";
/** The refusal reason when Tirion ended without a diff; a note may follow it in parentheses. */
export const NO_CHANGES = "Tirion made no changes";

/** `attempt` already counts the failed run; retry while it is below `maxRetries`. */
export function nextAfterFailure(record: IssueRecord, maxRetries: number): FailureDecision {
  if (record.attempt < maxRetries) return { to: "TIRION_RUNNING" };
  return { to: "REFUSED", reason: RETRIES_EXHAUSTED };
}
