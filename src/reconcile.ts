import path from "node:path";
import type { PrInfo } from "./git.js";
import type { PullRequestAnalysis } from "./sonar.js";
import { isTerminal, type IssueRecord, type IssueState } from "./state.js";
import type { CheckpointStore } from "./store.js";

export const ALREADY_DONE_NOTE = "already done, verified on remote";
export const PR_CLOSED_REASON = "PR closed by someone";

/** What the crew must do next for one issue. Each action carries only the data it needs. */
export type ReconcileAction =
  | { action: "start" }
  | { action: "recreateWorktree" }
  | { action: "skipToVerify"; commitSha: string }
  | { action: "resumeTirion"; sessionId: string; dirty: boolean }
  | { action: "adoptPr"; prNumber: number }
  | { action: "openPr"; remoteBranchExists: boolean }
  | { action: "retryOrRefuse" }
  | { action: "pollGate"; prNumber?: number }
  | { action: "markMerged"; prNumber?: number }
  | { action: "merge"; prNumber: number; headSha: string }
  | { action: "refuse"; reason: string }
  | { action: "skip" };

type Verdict = ReconcileAction & { note: string };

/** A decision for one issue; `note` is a short line for the ledger. */
export type ReconcileDecision = Verdict & { key: string };

/** Every reality check goes through these functions, so tests can fake all of them. */
export interface ReconcileDeps {
  /** Directory holding one worktree per key (`<worktreeRoot>/<key>`). */
  worktreeRoot: string;
  fs: {
    exists(target: string): Promise<boolean>;
  };
  git: {
    headSha(worktree: string): Promise<string>;
    isDirty(worktree: string): Promise<boolean>;
    findCommitWithTrailer(
      worktree: string,
      branch: string,
      key: string,
      baseSha?: string,
    ): Promise<string | undefined>;
    findRemoteBranch(branch: string): Promise<string | undefined>;
  };
  gh: {
    /** Any PR (open, merged or closed) whose head is `branch`. */
    findPrByHead(branch: string): Promise<PrInfo | undefined>;
  };
  sonar: {
    getPullRequestAnalysis(prNumber: number): Promise<PullRequestAnalysis | undefined>;
  };
  warn(message: string): void;
}

type Handler = (record: IssueRecord, deps: ReconcileDeps) => Promise<Verdict>;

function worktreeOf(record: IssueRecord, deps: ReconcileDeps): string {
  return path.resolve(deps.worktreeRoot, record.key);
}

function shortSha(sha: string): string {
  return sha.slice(0, 8);
}

async function startOrRecreate(record: IssueRecord, deps: ReconcileDeps): Promise<Verdict> {
  const worktree = worktreeOf(record, deps);
  if (!(await deps.fs.exists(worktree))) {
    return { action: "recreateWorktree", note: "worktree missing" };
  }
  const head = await deps.git.headSha(worktree);
  if (head !== record.baseSha) {
    return {
      action: "recreateWorktree",
      note: `worktree HEAD ${shortSha(head)} is not baseSha ${shortSha(record.baseSha)}`,
    };
  }
  return { action: "start", note: "worktree present at baseSha" };
}

async function afterTirionRunning(record: IssueRecord, deps: ReconcileDeps): Promise<Verdict> {
  const worktree = worktreeOf(record, deps);
  const commitSha = await deps.git.findCommitWithTrailer(
    worktree,
    record.branch,
    record.key,
    record.baseSha,
  );
  if (commitSha !== undefined) {
    return {
      action: "skipToVerify",
      commitSha,
      note: `commit ${shortSha(commitSha)} already carries the trailer; Tirion not rerun`,
    };
  }
  if (!(await deps.fs.exists(worktree))) {
    // Nothing to inspect: rebuild the worktree, then the same session id resumes.
    return { action: "recreateWorktree", note: "worktree missing before Tirion finished" };
  }
  const dirty = await deps.git.isDirty(worktree);
  return {
    action: "resumeTirion",
    sessionId: record.tirionSessionId,
    dirty,
    note: dirty
      ? "no trailer commit, uncommitted changes: resume Tirion on the working tree"
      : "no trailer commit, clean worktree: resume Tirion",
  };
}

async function afterLocalVerified(record: IssueRecord, deps: ReconcileDeps): Promise<Verdict> {
  const pr = await deps.gh.findPrByHead(record.branch);
  if (pr !== undefined) {
    return { action: "adoptPr", prNumber: pr.number, note: `PR #${pr.number} already exists (${pr.state})` };
  }
  const remoteBranchExists = (await deps.git.findRemoteBranch(record.branch)) !== undefined;
  return {
    action: "openPr",
    remoteBranchExists,
    note: remoteBranchExists ? "branch on remote, no PR yet" : "no remote branch and no PR",
  };
}

function retry(): Promise<Verdict> {
  return Promise.resolve({ action: "retryOrRefuse", note: "verification or gate failed earlier" });
}

function closedByOthers(prNumber: number): Verdict {
  return { action: "refuse", reason: PR_CLOSED_REASON, note: `PR #${prNumber} closed without merge` };
}

function prMissing(record: IssueRecord): Verdict {
  return {
    action: "refuse",
    reason: "PR not found",
    note: `no PR found for ${record.branch} although state is ${record.state}`,
  };
}

async function afterPrOpen(record: IssueRecord, deps: ReconcileDeps): Promise<Verdict> {
  const pr = await deps.gh.findPrByHead(record.branch);
  if (pr === undefined) return prMissing(record);
  if (pr.state === "MERGED") {
    return { action: "markMerged", prNumber: pr.number, note: `PR #${pr.number} merged meanwhile` };
  }
  if (pr.state !== "OPEN") return closedByOthers(pr.number);
  return { action: "pollGate", prNumber: pr.number, note: `PR #${pr.number} still open` };
}

async function gateMatchesHead(pr: PrInfo, deps: ReconcileDeps): Promise<boolean> {
  const analysis = await deps.sonar.getPullRequestAnalysis(pr.number);
  return analysis?.commitSha === pr.headRefOid && analysis.gateStatus === "OK";
}

async function afterGatePassed(record: IssueRecord, deps: ReconcileDeps): Promise<Verdict> {
  const pr = await deps.gh.findPrByHead(record.branch);
  if (pr === undefined) return prMissing(record);
  if (pr.state === "MERGED") {
    return { action: "markMerged", prNumber: pr.number, note: `PR #${pr.number} already merged` };
  }
  if (pr.state !== "OPEN") return closedByOthers(pr.number);
  const headMoved = record.headSha !== undefined && record.headSha !== pr.headRefOid;
  if (!headMoved && (await gateMatchesHead(pr, deps))) {
    return {
      action: "merge",
      prNumber: pr.number,
      headSha: pr.headRefOid,
      note: `gate OK for head ${shortSha(pr.headRefOid)}`,
    };
  }
  return {
    action: "pollGate",
    prNumber: pr.number,
    note: `gate does not belong to current head ${shortSha(pr.headRefOid)}`,
  };
}

async function afterMerged(record: IssueRecord, deps: ReconcileDeps): Promise<Verdict> {
  const pr = await deps.gh.findPrByHead(record.branch);
  if (pr?.state === "MERGED") return { action: "skip", note: ALREADY_DONE_NOTE };
  const found = pr === undefined ? "no PR found" : `PR #${pr.number} is ${pr.state}`;
  deps.warn(`${record.key}: recorded MERGED but ${found}`);
  return {
    action: "pollGate",
    prNumber: pr?.number ?? record.prNumber,
    note: `recorded MERGED but ${found}`,
  };
}

function done(): Promise<Verdict> {
  return Promise.resolve({ action: "skip", note: ALREADY_DONE_NOTE });
}

const HANDLERS: Readonly<Record<IssueState, Handler>> = {
  QUEUED: () => Promise.resolve({ action: "start", note: "not started yet" }),
  WORKTREE_READY: startOrRecreate,
  TIRION_RUNNING: afterTirionRunning,
  LOCAL_VERIFIED: afterLocalVerified,
  LOCAL_VERIFY_FAILED: retry,
  GATE_FAILED: retry,
  PR_OPEN: afterPrOpen,
  SONAR_PENDING: afterPrOpen,
  GATE_PASSED: afterGatePassed,
  MERGED: afterMerged,
  REFUSED: done,
};

/** Compares the saved state with git, GitHub and SonarQube. Never mutates the record. */
export async function reconcile(record: IssueRecord, deps: ReconcileDeps): Promise<ReconcileDecision> {
  const verdict = await HANDLERS[record.state](record, deps);
  return { ...verdict, key: record.key };
}

function byKey(a: IssueRecord, b: IssueRecord): number {
  return a.key.localeCompare(b.key);
}

/** Unfinished issues first, then terminal ones (for "skipped" log lines); each group sorted by key. */
export async function reconcileAll(
  store: Pick<CheckpointStore, "list" | "listUnfinished">,
  deps: ReconcileDeps,
): Promise<ReconcileDecision[]> {
  const unfinished = [...(await store.listUnfinished())].sort(byKey);
  const terminal = (await store.list()).filter((record) => isTerminal(record.state)).sort(byKey);
  const decisions: ReconcileDecision[] = [];
  for (const record of [...unfinished, ...terminal]) {
    decisions.push(await reconcile(record, deps));
  }
  return decisions;
}
