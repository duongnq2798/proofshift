import { mkdir, open, readFile, rename } from "node:fs/promises";
import path from "node:path";
import {
  AgentWorkflowRunner,
  defineWorkflow,
  OmegaRuntime,
  outputStep,
  tool,
  toolStep,
  ToolRegistry,
  type AgentWorkflowCheckpoint,
  type AgentWorkflowRunOutput,
  type ToolDefinition,
} from "@future-agi/omega-core";
import { UNKNOWN_RUN_MICROS } from "./budget.js";
import type { TargetConfig } from "./config.js";
import {
  assertDiffScope,
  type BaseStatus,
  type CommitInfo,
  type CreatePrInput,
  type MergeOutcome,
  type PrInfo,
  type RebaseOutcome,
} from "./git.js";
import { formatComplexityDetail, formatGateDetail } from "./ledger-format.js";
import { reconcile, type ReconcileDeps } from "./reconcile.js";
import { describeError } from "./retry.js";
import { conflictsWithMain, fileGoneAtTip, RESOLVED_UPSTREAM, retireRecord } from "./retire.js";
import type { SetupResult } from "./setup.js";
import type { PullRequestAnalysis, PullRequestGate, SonarIssue, SonarRule } from "./sonar.js";
import { waitForAnalysis } from "./scout.js";
import {
  isTerminal,
  NO_CHANGES,
  nextAfterFailure,
  transition,
  type IssueRecord,
  type IssueState,
} from "./state.js";
import type { CheckpointStore, Ledger, LedgerEvent } from "./store.js";
import {
  buildFixPrompt,
  type FixTarget,
  type RunTirionOptions,
  type TirionExitClass,
  type TirionRunResult,
} from "./tirion.js";
import type { VerifyItem, VerifyOptions, VerifyOutcome } from "./verify.js";
import {
  buildPrBody,
  buildPrTitle,
  formatGateFeedback,
  formatVerifyFeedback,
  withFeedback,
  type TirionNotes,
} from "./workflow-text.js";

export const WORKFLOW_STEPS = ["prepare", "fix", "verify", "pr", "gate", "merge"] as const;
export type WorkflowStepName = (typeof WORKFLOW_STEPS)[number];

/** Re-runs of Tirion that do not count as an attempt (exit 75, unknown session) before the run counts as failed. */
export const MAX_FREE_RERUNS = 3;
/** A pass ends in a merge, or in a rebase onto a moved `main` that the next pass gates again. */
export const MAX_MERGE_PASSES = 3;
/** Rebases onto a moved `main` after a failed gate, per record, before a failure costs a Tirion round again. */
export const MAX_STALE_BASE_REBASES = 2;

const FIX_STATES: readonly IssueState[] = [
  "WORKTREE_READY",
  "TIRION_RUNNING",
  "LOCAL_VERIFY_FAILED",
  "GATE_FAILED",
];
const AFTER_FAILURE_STATES: readonly IssueState[] = ["LOCAL_VERIFY_FAILED", "GATE_FAILED"];
const TO_MERGED: Partial<Record<IssueState, IssueState>> = {
  LOCAL_VERIFIED: "PR_OPEN",
  PR_OPEN: "SONAR_PENDING",
  SONAR_PENDING: "GATE_PASSED",
  GATE_PASSED: "MERGED",
};

// ---------------------------------------------------------------- deps

/** What the fixer may touch, and what the prompt needs: loaded from Sonar by the caller. */
export interface FixContext {
  issue: SonarIssue;
  rule: SonarRule;
  target: FixTarget;
  /** Exact paths and globs the diff may touch (see `assertDiffScope`). */
  allowedPaths: readonly string[];
}

/** Every side effect of the workflow. Tests replace all of them. */
export interface WorkflowOps {
  loadFixContext(record: IssueRecord): Promise<FixContext>;
  ensureWorktree(key: string, baseSha: string): Promise<string>;
  /** The target's `setup` commands in the worktree; idempotent (a marker file records what ran). */
  runSetup(worktree: string, baseSha: string): Promise<SetupResult>;
  resetWorktree(worktree: string, baseSha: string): Promise<void>;
  headSha(worktree: string): Promise<string>;
  /** A commit on `baseSha..branch` carrying the key and attempt trailers. */
  findAttemptCommit(
    worktree: string,
    branch: string,
    key: string,
    baseSha: string,
    attempt: number,
  ): Promise<string | undefined>;
  /** Commits the working tree with trailers; undefined when there is nothing to commit. */
  commit(worktree: string, info: CommitInfo): Promise<string | undefined>;
  changedFiles(worktree: string, baseSha: string): Promise<string[]>;
  runTirion(options: RunTirionOptions): Promise<TirionRunResult>;
  runVerify(worktree: string, items: readonly VerifyItem[], options: VerifyOptions): Promise<VerifyOutcome>;
  pushBranch(worktree: string, branch: string): Promise<void>;
  /** Idempotent: returns the existing PR for the branch if there is one. */
  createPr(input: CreatePrInput): Promise<PrInfo>;
  mergePr(prNumber: number, expectedHeadSha: string): Promise<MergeOutcome>;
  /** Closes the open PR of `branch` with a comment; the branch stays. Nothing happens when no PR is open. */
  closePr(branch: string, comment: string): Promise<void>;
  /** Is the record's Sonar issue still open? Asks SonarQube each time. */
  isSonarIssueOpen(record: IssueRecord): Promise<boolean>;
  /** Fetches `origin/<base_branch>` and returns its tip; no worktree needed. */
  fetchBaseTip(): Promise<string>;
  /** The revision of SonarQube's latest analysis of the base branch; undefined when there is none. */
  getLatestAnalysisRevision(): Promise<string | undefined>;
  /** Is `filePath` in the tree of commit `ref`? */
  fileExistsAt(ref: string, filePath: string): Promise<boolean>;
  /** Fetches `origin/<base_branch>`: its tip, and the merge-base of the worktree's HEAD with it. */
  baseStatus(worktree: string): Promise<BaseStatus>;
  /** Rebases the worktree's branch onto `onto`; on a conflict it aborts the rebase and says so. */
  rebaseOnto(worktree: string, onto: string): Promise<RebaseOutcome>;
  getPullRequestGate(prNumber: number): Promise<PullRequestGate>;
  getPullRequestAnalysis(prNumber: number): Promise<PullRequestAnalysis | undefined>;
  /** The open issues of one pull request's analysis. */
  getPullRequestIssues(prNumber: number): Promise<SonarIssue[]>;
  /** Cognitive complexity of a file on the base branch and in the pull request. Optional: it is only for the report. */
  getFileComplexity?(prNumber: number, filePath: string): Promise<FileComplexity>;
}

/** `undefined` for a side Sonar has no value for. */
export interface FileComplexity {
  base: number | undefined;
  head: number | undefined;
}

export interface WorkflowDeps {
  target: TargetConfig;
  maxRetries: number;
  sonarPollMs: number;
  sonarTimeoutMs: number;
  /** Run every verify item, not only those the diff touches. */
  verifyAll?: boolean;
  /** True once the crew is shutting down: a verify command ended by a signal then leaves the issue where it is. */
  shouldStop?: () => boolean;
  /** Root of the ProofShift project (Tirion's sandbox root). */
  projectRoot: string;
  /** `.proofshift/`: checkpoints, baselines, artifacts and Tirion result files live under it. */
  stateDir: string;
  ops: WorkflowOps;
  store: Pick<CheckpointStore, "save">;
  ledger: Pick<Ledger, "append">;
  /** Reality checks for `reconcile`; its `worktreeRoot` is where worktrees live. */
  reconcile: ReconcileDeps;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

// ----------------------------------------------------------- artifacts

/** Things a later step needs but the `IssueRecord` does not hold. Kept in `<stateDir>/artifacts/<key>.json`. */
export interface Artifacts {
  tirion?: TirionNotes & { changedFiles: string[]; usdMicros: number | null };
  verify?: VerifyOutcome;
  /** True from the rebase onto a moved base until `verify_cpu` has passed again on the rebased branch. */
  reverify?: boolean;
  /** Rebases made because the gate failed on a base that `main` had left (bounded by `MAX_STALE_BASE_REBASES`). */
  staleBaseRebases?: number;
  /** Why the last attempt failed; appended to the next Tirion prompt. */
  feedback?: string;
}

export function artifactsFile(stateDir: string, key: string): string {
  return path.join(stateDir, "artifacts", `${key}.json`);
}

export function omegaCheckpointFile(stateDir: string, key: string): string {
  return path.join(stateDir, "checkpoints", `${key}.omega.json`);
}

/** Temp file, fsync, rename: a reader sees the old file or the new one, never half of one. */
export async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const handle = await open(tmp, "w");
  try {
    await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, file);
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch {
    return undefined; // missing or torn: callers fall back to "nothing saved"
  }
}

export async function loadOmegaCheckpoint(file: string): Promise<AgentWorkflowCheckpoint | undefined> {
  const value = (await readJson(file)) as { nextNodeIds?: unknown; phase?: unknown } | undefined;
  // A `failed` checkpoint re-runs the step that failed. Any other checkpoint with nothing left to run
  // belongs to a finished run: start fresh instead.
  const hasNext = Array.isArray(value?.nextNodeIds) && value.nextNodeIds.length > 0;
  if (!hasNext && value?.phase !== "failed") return undefined;
  return value as AgentWorkflowCheckpoint;
}

// ------------------------------------------------------------ one issue

type FixOutcome = "committed" | "failed" | "refused" | "halted";
type GateVerdict = "OK" | "ERROR" | "TIMEOUT";

function agentFor(to: IssueState): string {
  return to === "WORKTREE_READY" || to === "TIRION_RUNNING" ? "fixer" : "verifier";
}

function firstLine(text: string): string {
  return text.split("\n").find((line) => line.trim() !== "")?.trim() ?? "";
}

function shortSha(sha: string): string {
  return sha.slice(0, 8);
}

/**
 * The `tirion` ledger event: class, exit and cost. A run that never started says why (`reason=`) and costs 0;
 * a non-zero exit carries the end of Tirion's output (`tail=`), so the ledger says what went wrong.
 */
function tirionDetail(result: TirionRunResult): string {
  const head = `class=${result.class} exit=${result.exitCode} ${costDetail(result.usdMicros)}`;
  if (result.class === "not_started") return `${head} reason=${result.notStartedDetail ?? `exit ${result.exitCode}`}`;
  return result.outputTail === undefined ? head : `${head} tail=${result.outputTail}`;
}

/** `usdMicros=<n>`, or `usdMicros=unknown` with what the budget does about it when Tirion left no result file. */
function costDetail(usdMicros: number | null): string {
  if (usdMicros !== null) return `usdMicros=${usdMicros}`;
  return `usdMicros=unknown (the budget counts $${(UNKNOWN_RUN_MICROS / 1_000_000).toFixed(2)} for this run)`;
}

/** ` defects=<base>-><head>`: the defects of every no-regression command, added up; empty without such a command. */
function defectSummary(outcome: VerifyOutcome): string {
  const judged = outcome.results.filter((result) => result.baseline !== undefined && result.head !== undefined);
  if (judged.length === 0) return "";
  const sum = (counts: number[]): number => counts.reduce((total, count) => total + count, 0);
  const base = sum(judged.map((result) => result.baseline?.count ?? 0));
  const head = sum(judged.map((result) => result.head?.count ?? 0));
  return ` defects=${base}->${head}`;
}

/** What the refusal says when the gate could not run; the report and `requeue` key on this prefix. */
export function gateErrorNote(error: string): string {
  return `behavior gate could not run: ${error}`;
}

function verdictOf(outcome: VerifyOutcome): string {
  if (outcome.error !== undefined) return "error";
  return outcome.ok ? "pass" : "fail";
}

function failureNote(outcome: VerifyOutcome): string {
  const failed = outcome.results.filter((result) => !result.ok).map((result) => result.cmd);
  return `behavior gate failed: ${failed.join("; ")}`;
}

/** The state of one issue while its workflow runs. Every phase is safe to call again. */
export class IssueRun {
  private fixContext: Promise<FixContext> | undefined;

  constructor(
    public record: IssueRecord,
    private readonly deps: WorkflowDeps,
  ) {}

  get done(): boolean {
    return isTerminal(this.record.state);
  }

  get worktree(): string {
    return path.resolve(this.deps.reconcile.worktreeRoot, this.record.key);
  }

  // -------- bookkeeping

  /** Set once a signal cut a step short: no later step runs in this process, and the record keeps its state. */
  halted = false;

  /** Set when Tirion could not be started: the crew stops, and the record is where it was before Tirion. */
  infrastructure: string | undefined;

  /** The record as it was before it last moved into TIRION_RUNNING: what a Tirion that never started goes back to. */
  private beforeTirion: IssueRecord | undefined;

  /** Stops this run where it is, without refusing the record. */
  private async halt(detail: string): Promise<void> {
    this.halted = true;
    await this.log({ kind: "interrupted", agent: agentFor(this.record.state), detail });
  }

  /** True, after halting, when the gate was cut short by a signal while the crew shuts down. */
  private async gateInterrupted(outcome: VerifyOutcome): Promise<boolean> {
    if (this.deps.shouldStop?.() !== true) return false;
    const cut = outcome.results.find((result) => result.interrupted === true);
    if (cut === undefined) return false;
    await this.halt(`verify interrupted: ${cut.cmd}`);
    return true;
  }

  async move(to: IssueState, note: string, patch: Partial<IssueRecord> = {}): Promise<void> {
    const from = this.record.state;
    if (to === "TIRION_RUNNING" && from !== to) this.beforeTirion = this.record;
    this.record = { ...transition(this.record, to, note, this.deps.now()), ...patch };
    await this.deps.store.save(this.record);
    await this.log({ kind: "transition", agent: agentFor(to), from, to, detail: note });
  }

  async log(event: Omit<LedgerEvent, "ts" | "key">): Promise<void> {
    await this.deps.ledger.append({ ts: this.deps.now().toISOString(), key: this.record.key, ...event });
  }

  async artifacts(): Promise<Artifacts> {
    const value = await readJson(artifactsFile(this.deps.stateDir, this.record.key));
    return typeof value === "object" && value !== null ? (value as Artifacts) : {};
  }

  async patchArtifacts(patch: Artifacts): Promise<void> {
    const merged = { ...(await this.artifacts()), ...patch };
    await writeJsonAtomic(artifactsFile(this.deps.stateDir, this.record.key), merged);
  }

  private loadFixContext(): Promise<FixContext> {
    this.fixContext ??= this.deps.ops.loadFixContext(this.record);
    return this.fixContext;
  }

  /** Compares the record with git, GitHub and SonarQube; applies the decisions that end an issue. */
  async syncWithReality(): Promise<void> {
    if (this.done) return;
    const decision = await reconcile(this.record, this.deps.reconcile);
    if (decision.action === "markMerged") await this.fastForwardMerged(decision.note, decision.prNumber);
    if (decision.action === "refuse") await this.move("REFUSED", decision.reason);
  }

  /** Walks the legal transitions up to MERGED for a PR that is already merged on GitHub. */
  private async fastForwardMerged(note: string, prNumber?: number): Promise<void> {
    const patch: Partial<IssueRecord> = prNumber === undefined ? {} : { prNumber };
    for (let next = TO_MERGED[this.record.state]; next !== undefined; next = TO_MERGED[this.record.state]) {
      await this.move(next, note, patch);
    }
  }

  private async ensureWorktreeExists(): Promise<void> {
    if (await this.deps.reconcile.fs.exists(this.worktree)) return;
    await this.deps.ops.ensureWorktree(this.record.key, this.record.baseSha);
    await this.log({ kind: "worktree", agent: "fixer", detail: "worktree recreated" });
  }

  // -------- retire

  /** Ends the record as REFUSED, closing its open PR with the reason. The branch stays. */
  async retire(reason: string): Promise<void> {
    const { ops, store, ledger, now } = this.deps;
    const closePr = (branch: string, comment: string): Promise<void> => ops.closePr(branch, comment);
    this.record = await retireRecord(this.record, reason, { store, ledger, now, closePr }, agentFor("REFUSED"));
  }

  /** False, after retiring the record, when its Sonar issue is no longer open. */
  private async stillOpen(): Promise<boolean> {
    if (await this.deps.ops.isSonarIssueOpen(this.record)) return true;
    await this.retire(RESOLVED_UPSTREAM);
    return false;
  }

  // -------- prepare

  async prepare(): Promise<void> {
    await this.syncWithReality();
    if (this.done || !(await this.stillOpen())) return;
    if (this.record.state === "QUEUED") {
      if (!(await this.startFromTip())) return;
      await this.deps.ops.ensureWorktree(this.record.key, this.record.baseSha);
      if (!(await this.ensureSetup())) return;
      await this.move("WORKTREE_READY", "worktree ready");
      return;
    }
    await this.ensureWorktreeExists();
    await this.ensureSetup();
  }

  /**
   * Before the first worktree: if `main` has left the record's `baseSha`, work starts from the tip. The key stays.
   * False, after retiring the record, when the file is gone at the tip.
   */
  private async startFromTip(): Promise<boolean> {
    const { ops } = this.deps;
    const tip = await ops.fetchBaseTip();
    if (tip === this.record.baseSha) return true;
    if (!(await ops.fileExistsAt(tip, this.record.filePath))) {
      await this.retire(fileGoneAtTip(tip));
      return false;
    }
    this.record = { ...this.record, baseSha: tip };
    await this.deps.store.save(this.record);
    await this.log({ kind: "base", agent: "fixer", detail: `base moved to ${shortSha(tip)} before work started` });
    return true;
  }

  /** Runs the target's `setup` (a no-op once done). Returns false after refusing the issue because setup failed. */
  private async ensureSetup(): Promise<boolean> {
    if (this.deps.target.setup.length === 0) return true;
    const result = await this.deps.ops.runSetup(this.worktree, this.record.baseSha);
    if (result.status === "interrupted") {
      // Not the issue's fault: leave the record as it is; reconcile picks it up on the next start.
      await this.halt(`setup interrupted: ${result.cmd}`);
      return false;
    }
    if (result.status === "failed") {
      await this.log({ kind: "setup", agent: "fixer", detail: `${result.cmd}\n${result.output}` });
      await this.move("REFUSED", `setup failed: ${result.cmd}`);
      return false;
    }
    if (result.status === "ran") {
      await this.log({ kind: "setup", agent: "fixer", detail: `${result.commands} setup command(s) ok` });
    }
    return true;
  }

  // -------- fix

  /** After this, the branch holds a commit for the current attempt (state TIRION_RUNNING), or the issue is over. */
  async ensureFixed(): Promise<void> {
    await this.syncWithReality();
    if (this.done || !FIX_STATES.includes(this.record.state)) return;
    await this.ensureWorktreeExists();
    if (AFTER_FAILURE_STATES.includes(this.record.state) && !(await this.retryOrRefuse())) return;
    if (this.record.state === "WORKTREE_READY") {
      await this.move("TIRION_RUNNING", `attempt ${this.record.attempt + 1}`);
    }
    if (await this.currentAttemptCommit()) {
      await this.checkScope();
    } else {
      await this.fixUntilCommitted();
    }
  }

  private currentAttemptCommit(): Promise<string | undefined> {
    const { key, branch, baseSha, attempt } = this.record;
    return this.deps.ops.findAttemptCommit(this.worktree, branch, key, baseSha, attempt + 1);
  }

  private async fixUntilCommitted(): Promise<void> {
    while (!this.done) {
      const outcome = await this.fixOnce();
      if (outcome === "committed") return this.checkScope();
      if (outcome === "halted") return;
      if (outcome === "failed" && !(await this.retryOrRefuse())) return;
    }
  }

  /** Counts the failure when the state allows it, then retries or refuses. Returns whether Tirion runs again. */
  private async retryOrRefuse(): Promise<boolean> {
    const decision = nextAfterFailure(this.record, this.deps.maxRetries);
    if (decision.to === "REFUSED") {
      await this.move("REFUSED", decision.reason);
      return false;
    }
    await this.move("TIRION_RUNNING", `retry, attempt ${this.record.attempt + 1}`);
    return true;
  }

  private async fixOnce(): Promise<FixOutcome> {
    const result = await this.callTirion();
    if (result.class === "not_started") return this.haltNotStarted(result);
    // The behavior gate is the authority, not Tirion's opinion of itself: any diff goes to the verifier.
    const commit = NO_DIFF_CLASSES.includes(result.class) ? undefined : await this.commitDiff(result);
    if (commit !== undefined) return "committed";
    if (result.class === "ok" && this.record.attempt === 0) {
      await this.refuseNoChange();
      return "refused";
    }
    const tail = result.outputTail === undefined ? "" : `\nTirion's last output: ${result.outputTail}`;
    return this.failAttempt(`Tirion ended with ${result.class} (exit ${result.exitCode}) and left no change.\n${result.finalText}${tail}`);
  }

  /**
   * The Tirion command could not be started (an operator's PATH, not the issue): no attempt counts, nothing is
   * charged, and the record goes back to the state it had before Tirion. The crew stops.
   */
  private async haltNotStarted(result: TirionRunResult): Promise<FixOutcome> {
    const reason = result.notStartedDetail ?? `exit ${result.exitCode}`;
    const before = this.beforeTirion;
    if (before !== undefined && this.record.state === "TIRION_RUNNING") {
      this.record = before;
      await this.deps.store.save(before);
    }
    this.halted = true;
    this.infrastructure = `Tirion could not be started: ${reason}`;
    await this.log({
      kind: "infrastructure",
      agent: "fixer",
      detail: `${this.infrastructure}; the issue stays ${this.record.state}, no attempt counted`,
    });
    return "halted";
  }

  /**
   * Tirion saw nothing to change: maybe a merged PR already fixed the issue and SonarQube has not caught up.
   * Waits for the analysis of the base tip, then asks again: retired as resolved upstream, or refused.
   */
  private async refuseNoChange(): Promise<void> {
    const { ops, target, sonarPollMs, sonarTimeoutMs, sleep } = this.deps;
    const tip = await ops.fetchBaseTip();
    const analysis = { source: { getLatestAnalysisRevision: () => ops.getLatestAnalysisRevision() }, pollMs: sonarPollMs, timeoutMs: sonarTimeoutMs, sleep };
    if (!(await waitForAnalysis(analysis, target.sonar_project, tip))) {
      await this.move("REFUSED", `${NO_CHANGES} (SonarQube had not analysed ${tip} yet)`);
      return;
    }
    if (await this.stillOpen()) await this.move("REFUSED", NO_CHANGES);
  }

  private async failAttempt(feedback: string): Promise<FixOutcome> {
    await this.patchArtifacts({ feedback });
    await this.move("LOCAL_VERIFY_FAILED", firstLine(feedback));
    return "failed";
  }

  private async tirionOptions(): Promise<RunTirionOptions> {
    const { record } = this,
      context = await this.loadFixContext();
    const feedback = record.attempt > 0 ? (await this.artifacts()).feedback : undefined;
    return {
      worktree: this.worktree,
      sessionId: record.tirionSessionId,
      resultFile: path.join(this.deps.stateDir, "tirion", `${record.key}.json`),
      projectRoot: this.deps.projectRoot,
      log: (line) => this.log({ kind: "warning", agent: "fixer", detail: line }),
      task: withFeedback(buildFixPrompt(context.issue, context.rule, context.target), feedback),
    };
  }

  /** Runs Tirion, rerunning (without counting) after exit 75 or an unknown session. Throws when interrupted. */
  private async callTirion(): Promise<TirionRunResult> {
    const options = await this.tirionOptions();
    let result = await this.deps.ops.runTirion(options);
    for (let rerun = 0; rerun < MAX_FREE_RERUNS && isFreeRerun(result); rerun++) {
      if (result.class === "unknown_session") {
        await this.deps.ops.resetWorktree(this.worktree, this.record.baseSha);
      }
      result = await this.deps.ops.runTirion(options);
    }
    await this.log({
      kind: "tirion",
      agent: "fixer",
      detail: tirionDetail(result),
    });
    if (result.class === "interrupted") {
      throw new Error(`Tirion was interrupted (exit ${result.exitCode}); the step will resume`);
    }
    return result;
  }

  private async commitDiff(result: TirionRunResult): Promise<string | undefined> {
    const { record } = this;
    const sha = await this.deps.ops.commit(this.worktree, {
      key: record.key,
      attempt: record.attempt + 1,
      issueKey: record.sonarIssueKey,
      rule: record.rule,
      summary: result.structured?.summary ?? "",
    });
    if (sha !== undefined) {
      await this.log({ kind: "commit", agent: "fixer", detail: `committed ${shortSha(sha)} tirion_self=${result.class}` });
      await this.patchArtifacts({
        tirion: {
          summary: result.structured?.summary ?? firstLine(result.finalText),
          behaviorRisk: result.structured?.behavior_risk ?? "",
          changedFiles: result.structured?.changed_files ?? [],
          usdMicros: result.usdMicros,
        },
      });
    }
    return sha;
  }

  private async checkScope(): Promise<void> {
    const context = await this.loadFixContext();
    const changed = await this.deps.ops.changedFiles(this.worktree, this.record.baseSha);
    const scope = assertDiffScope(changed, context.allowedPaths);
    if (!scope.ok) await this.move("REFUSED", `out-of-scope changes: ${scope.outside.join(", ")}`);
  }

  // -------- verify

  /** After this, the behavior gate has passed for the current commit (LOCAL_VERIFIED), or the issue is over. */
  async ensureVerified(): Promise<void> {
    for (;;) {
      await this.ensureFixed();
      if (this.done || this.halted) return;
      if (this.record.state === "LOCAL_VERIFIED") {
        await this.reverifyIfPending();
        return;
      }
      if (this.record.state !== "TIRION_RUNNING") return;
      const outcome = await this.runBehaviorGate();
      if (await this.gateInterrupted(outcome)) return;
      if (outcome.ok) return this.move("LOCAL_VERIFIED", "behavior gate passed");
      // A gate that could not run says nothing about the change: no Tirion retry, no counted attempt.
      if (outcome.error !== undefined) return this.move("REFUSED", gateErrorNote(outcome.error));
      await this.patchArtifacts({ feedback: formatVerifyFeedback(outcome) });
      await this.move("LOCAL_VERIFY_FAILED", failureNote(outcome));
      if (!(await this.retryOrRefuse())) return;
    }
  }

  /**
   * After a rebase onto a moved base the branch is not the one that was verified: run `verify_cpu` again.
   * No Tirion call and no counted attempt. A failure ends the issue (its PR closed); false then.
   */
  private async reverifyIfPending(): Promise<boolean> {
    if (!(await this.artifacts()).reverify) return true;
    const outcome = await this.runBehaviorGate();
    if (await this.gateInterrupted(outcome)) return false;
    await this.patchArtifacts({ reverify: false });
    if (outcome.ok) return true;
    const rebased = `after rebasing onto ${shortSha(this.record.baseSha)}`;
    await this.retire(
      outcome.error === undefined ? `behavior gate failed ${rebased}: ${failureNote(outcome)}` : `${gateErrorNote(outcome.error)} ${rebased}`,
    );
    return false;
  }

  private async runBehaviorGate(): Promise<VerifyOutcome> {
    const context = await this.loadFixContext();
    const outcome = await this.deps.ops.runVerify(this.worktree, this.deps.target.verify_cpu, {
      baselineDir: path.join(this.deps.stateDir, "baselines"),
      key: this.record.key,
      baseSha: this.record.baseSha,
      all: this.deps.verifyAll ?? false,
      vars: { workspace: context.target.pkg },
    });
    await this.patchArtifacts({ verify: outcome });
    const passed = outcome.results.filter((result) => result.ok).length;
    await this.log({
      kind: "verify",
      agent: "verifier",
      detail:
        `${verdictOf(outcome)}: ${passed}/${outcome.results.length} commands ok, ${outcome.skipped.length} skipped` +
        defectSummary(outcome),
    });
    return outcome;
  }

  // -------- pr

  /** After this, a PR exists for the verified head (PR_OPEN or later), or the issue is over. */
  async ensurePr(): Promise<void> {
    await this.ensureVerified();
    if (this.done || this.halted || this.record.state !== "LOCAL_VERIFIED") return;
    await this.ensureWorktreeExists();
    await this.deps.ops.pushBranch(this.worktree, this.record.branch);
    const head = await this.deps.ops.headSha(this.worktree);
    const pr = await this.deps.ops.createPr(await this.prInput());
    if (pr.state === "MERGED") return this.fastForwardMerged(`PR #${pr.number} already merged`, pr.number);
    if (pr.state !== "OPEN") return this.move("REFUSED", `PR #${pr.number} is ${pr.state}`);
    await this.move("PR_OPEN", `PR #${pr.number} open for ${shortSha(head)}`, { prNumber: pr.number, headSha: head });
  }

  private async prInput(): Promise<CreatePrInput> {
    const { record } = this;
    const [context, artifacts] = [await this.loadFixContext(), await this.artifacts()];
    return {
      branch: record.branch,
      base: this.deps.target.base_branch,
      title: buildPrTitle(record, artifacts.tirion, context.issue.message),
      body: buildPrBody({ record, message: context.issue.message, notes: artifacts.tirion, verify: artifacts.verify }),
    };
  }

  // -------- gate

  /** After this, SonarQube passed the PR gate for the current head (GATE_PASSED), or the issue is over. */
  async ensureGate(): Promise<void> {
    for (;;) {
      await this.ensurePr();
      if (this.done || !["PR_OPEN", "SONAR_PENDING"].includes(this.record.state)) return;
      if (this.record.state === "PR_OPEN") await this.move("SONAR_PENDING", "waiting for the quality gate");
      const verdict = await this.pollGate();
      if (verdict === "OK") return this.move("GATE_PASSED", `gate OK for ${shortSha(this.record.headSha ?? "")}`);
      if (verdict === "TIMEOUT") return this.move("REFUSED", "SonarQube gate timed out");
      const stale = await this.rebaseIfBaseMoved();
      if (stale === "retired") return;
      if (stale === "rebased") continue; // push, and gate the new head: no Tirion round, no counted attempt
      await this.recordGateFailure();
      if (!(await this.retryOrRefuse())) return;
    }
  }

  /**
   * A failed gate on a PR whose base is not the tip of `main` says little about the fix: rebase, verify again
   * and gate again before spending a Tirion round. At most `MAX_STALE_BASE_REBASES` times per record.
   */
  private async rebaseIfBaseMoved(): Promise<"none" | "rebased" | "retired"> {
    const done = (await this.artifacts()).staleBaseRebases ?? 0;
    if (done >= MAX_STALE_BASE_REBASES) return "none";
    const status = await this.deps.ops.baseStatus(this.worktree);
    if (status.mergeBase === status.tip) return "none";
    await this.patchArtifacts({ staleBaseRebases: done + 1 });
    const note = `gate failed on a stale base: rebased onto ${shortSha(status.tip)}, checking the gate again`;
    return this.rebaseAndReverify(status.tip, note);
  }

  private async recordGateFailure(): Promise<void> {
    const prNumber = this.record.prNumber ?? 0;
    const [gate, issues] = [
      await this.deps.ops.getPullRequestGate(prNumber),
      await this.deps.ops.getPullRequestIssues(prNumber),
    ];
    await this.patchArtifacts({ feedback: formatGateFeedback(gate.conditions, issues) });
    await this.move("GATE_FAILED", `quality gate failed on PR #${prNumber}`);
  }

  /** What the morning report reads: the gate's verdict with its failed conditions, and the file's complexity. */
  private async logGate(prNumber: number, gate: PullRequestGate): Promise<void> {
    const failed = gate.conditions.filter((condition) => condition.status === "ERROR").map((condition) => condition.metricKey);
    await this.log({ kind: "gate", agent: "verifier", detail: formatGateDetail(prNumber, gate.status, failed) });
    await this.logComplexity(prNumber);
  }

  /** Best effort: no event when Sonar has no value for either side, or the call fails. */
  private async logComplexity(prNumber: number): Promise<void> {
    const { ops } = this.deps;
    if (ops.getFileComplexity === undefined) return;
    try {
      const { base, head } = await ops.getFileComplexity(prNumber, this.record.filePath);
      if (base === undefined || head === undefined) return;
      await this.log({
        kind: "complexity",
        agent: "verifier",
        detail: formatComplexityDetail(prNumber, this.record.filePath, base, head),
      });
    } catch {
      // The report prints "unknown" for it.
    }
  }

  /** Polls until the gate is OK or ERROR for the head we pushed (not an older analysis), or the timeout. */
  private async pollGate(): Promise<GateVerdict> {
    const { prNumber, headSha } = this.record;
    if (prNumber === undefined || headSha === undefined) throw new Error(`${this.record.key}: no PR to poll`);
    const deadline = this.deps.now().getTime() + this.deps.sonarTimeoutMs;
    for (;;) {
      const analysis = await this.deps.ops.getPullRequestAnalysis(prNumber);
      if (analysis?.commitSha === headSha) {
        const gate = await this.deps.ops.getPullRequestGate(prNumber);
        if (gate.status !== "NONE") {
          await this.logGate(prNumber, gate);
          return gate.status;
        }
      }
      if (this.deps.now().getTime() >= deadline) return "TIMEOUT";
      await this.deps.sleep(this.deps.sonarPollMs);
    }
  }

  // -------- merge

  async finish(): Promise<void> {
    for (let pass = 0; pass < MAX_MERGE_PASSES; pass++) {
      await this.ensureGate();
      if (this.record.state !== "GATE_PASSED") return;
      const decision = await reconcile(this.record, this.deps.reconcile);
      if (decision.action === "merge") {
        const verdict = await this.checkBeforeMerge();
        if (verdict === "current") return this.merge(decision.prNumber, decision.headSha);
        if (verdict === "retired") return;
        continue; // rebased and verified: push, and gate the new head
      }
      if (decision.action === "markMerged") return this.fastForwardMerged(decision.note, decision.prNumber);
      if (decision.action === "refuse") return this.move("REFUSED", decision.reason);
      // The head moved, or the gate belongs to another commit: push and gate again.
      await this.move("LOCAL_VERIFIED", decision.note);
    }
    throw new Error(`${this.record.key}: the quality gate keeps moving off the head`);
  }

  /**
   * Right before the merge: the Sonar issue is still open, and the branch was verified on the current base.
   * A moved base means a rebase; the branch then goes back through verify, push and gate.
   */
  private async checkBeforeMerge(): Promise<"current" | "rebased" | "retired"> {
    if (!(await this.stillOpen())) return "retired";
    await this.ensureWorktreeExists();
    const [status, head] = [await this.deps.ops.baseStatus(this.worktree), await this.deps.ops.headSha(this.worktree)];
    // A head other than the gated one is a rebase that a crash cut short: it has not been verified.
    if (status.mergeBase === status.tip && head === this.record.headSha) return "current";
    return this.rebaseAndReverify(status.tip, `main moved to ${shortSha(status.tip)}: rebased, verifying again`);
  }

  private async rebaseAndReverify(tip: string, note: string): Promise<"rebased" | "retired"> {
    if ((await this.deps.ops.rebaseOnto(this.worktree, tip)) === "conflict") {
      await this.retire(conflictsWithMain(tip));
      return "retired";
    }
    await this.patchArtifacts({ reverify: true });
    await this.move("LOCAL_VERIFIED", note, { baseSha: tip });
    return (await this.reverifyIfPending()) ? "rebased" : "retired";
  }

  private async merge(prNumber: number, headSha: string): Promise<void> {
    const outcome = await this.deps.ops.mergePr(prNumber, headSha);
    await this.move("MERGED", `PR #${prNumber} ${outcome}`);
  }
}

/** Tirion ended in a way that says nothing about the worktree: a rerun, or a stop the step resumes from. */
const NO_DIFF_CLASSES: readonly TirionExitClass[] = ["interrupted", "retryable", "unknown_session"];

function isFreeRerun(result: TirionRunResult): boolean {
  return result.class === "retryable" || result.class === "unknown_session";
}

// ------------------------------------------------------------- the graph

interface StepResult {
  [key: string]: string | boolean;
  step: string;
  state: string;
  done: boolean;
}

const STEP_PHASES: Record<WorkflowStepName, (run: IssueRun) => Promise<void>> = {
  prepare: (run) => run.prepare(),
  fix: (run) => run.ensureFixed(),
  verify: (run) => run.ensureVerified(),
  pr: (run) => run.ensurePr(),
  gate: (run) => run.ensureGate(),
  merge: (run) => run.finish(),
};

function stepTool(run: IssueRun, deps: WorkflowDeps, name: WorkflowStepName): ToolDefinition {
  return tool({
    name: `proofshift_${name}`,
    description: `ProofShift step "${name}": idempotent, driven by the issue record and by reality.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: true },
    execute: async (): Promise<StepResult> => {
      try {
        if (!run.halted) await STEP_PHASES[name](run);
      } catch (error) {
        // The step error reaches the crew as a string: keep the network cause (`fetch failed (ETIMEDOUT: ...)`) in it.
        throw new Error(describeError(error), { cause: error });
      }
      await deps.store.save(run.record);
      await run.log({ kind: "step", agent: "workflow", detail: `${name} finished in ${run.record.state}` });
      return { step: name, state: run.record.state, done: run.done };
    },
  }) as ToolDefinition;
}

/** The deterministic graph: prepare, fix, verify, pr, gate, merge. No agent step, so no model is called. */
export function buildIssueWorkflow(run: IssueRun, deps: WorkflowDeps) {
  const tools = WORKFLOW_STEPS.map((name) => stepTool(run, deps, name));
  const steps = WORKFLOW_STEPS.map((name, index) =>
    toolStep(name, tools[index] as ToolDefinition, { arguments: {}, label: name }),
  );
  const definition = defineWorkflow({
    id: "proofshift-issue",
    name: "ProofShift issue",
    steps: [...steps, outputStep("done")],
  });
  return { workflow: definition.workflow, tools };
}

export interface IssueRunResult {
  record: IssueRecord;
  /** `skipped` for a record that was already MERGED or REFUSED; else the Omega run status. */
  status: AgentWorkflowRunOutput["status"] | "skipped";
  /** True when the run continued from a saved Omega checkpoint. */
  resumed: boolean;
  /** Why the crew must stop: Tirion could not be started. The record is back where it was before Tirion. */
  infrastructure?: string;
  /** On a run that did not succeed: the message of the step that failed (for example `fetch failed`). */
  error?: string;
}

/** The message of the last failed step, or the run's own reason; undefined when there is none. */
function failureOf(output: AgentWorkflowRunOutput): string | undefined {
  const failed = output.steps.filter((step) => step.status === "failed" && step.error !== undefined && step.error !== "");
  return failed[failed.length - 1]?.error ?? output.statusReason;
}

/**
 * Runs the workflow for one issue. Continues from `.proofshift/checkpoints/<key>.omega.json` when it exists
 * (the step that was in flight re-runs, and is safe to), else starts fresh. A terminal record does nothing.
 */
export async function runIssue(record: IssueRecord, deps: WorkflowDeps): Promise<IssueRunResult> {
  if (isTerminal(record.state)) return { record, status: "skipped", resumed: false };
  const run = new IssueRun(record, deps);
  const { workflow, tools } = buildIssueWorkflow(run, deps);
  const registry = tools.reduce((all, item) => all.register(item), new ToolRegistry());
  const file = omegaCheckpointFile(deps.stateDir, record.key);
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools: registry }),
    // Tool steps re-run on resume by design; the journal would refuse to replay a started one.
    journal: false,
    onEvent: async (event) => {
      if (event.kind === "workflow.checkpointed" && event.checkpoint !== undefined) {
        await writeJsonAtomic(file, event.checkpoint);
      }
    },
  });
  const input = { input: { key: record.key } };
  const checkpoint = await loadOmegaCheckpoint(file);
  const output =
    checkpoint === undefined
      ? await runner.run(workflow, input)
      : await runner.resume(workflow, input, { checkpoint });
  const error = output.status === "failed" ? failureOf(output) : undefined;
  return {
    record: run.record,
    status: output.status,
    resumed: checkpoint !== undefined,
    ...(run.infrastructure === undefined ? {} : { infrastructure: run.infrastructure }),
    ...(error === undefined ? {} : { error }),
  };
}
