import { access } from "node:fs/promises";
import type { TargetConfig } from "./config.js";
import {
  baseStatus,
  changedFiles,
  closeOpenPr,
  commitWithTrailers,
  createPr,
  defaultRunner,
  ensureWorktree,
  fetchBaseTip,
  fileExistsAt,
  findCommitWithTrailer,
  findPrByHead,
  findRemoteBranch,
  mergePr,
  pushBranch,
  rebaseOnto,
  resetWorktree,
  type Runner,
} from "./git.js";
import type { ReconcileDeps } from "./reconcile.js";
import type { SonarClient } from "./sonar.js";
import { ensureSetup } from "./setup.js";
import { runTirion, type TirionDeps } from "./tirion.js";
import { runVerify } from "./verify.js";
import type { FileComplexity, FixContext, WorkflowOps } from "./workflow.js";

export interface WorkflowOpsOptions {
  target: TargetConfig;
  /** The clone of the target repo that owns the worktrees. */
  repoDir: string;
  /** Directory holding one worktree per key. */
  worktreeRoot: string;
  sonar: Pick<
    SonarClient,
    "getPullRequestGate" | "getPullRequestAnalysis" | "searchIssues" | "getMeasures" | "getLatestAnalysisRevision"
  >;
  loadFixContext: (record: Parameters<WorkflowOps["loadFixContext"]>[0]) => Promise<FixContext>;
  tirionDeps?: TirionDeps;
  /** The executable that stands in for `tirion` (the plug-test fixture's fake). */
  tirionCommand?: string;
  /** Runs `gh`. Defaults to the real one. */
  run?: Runner;
  /** True once the crew is shutting down; a setup command that fails then was cut short. */
  shouldStop?: () => boolean;
}

async function gitOut(cwd: string, args: readonly string[]): Promise<string> {
  return (await defaultRunner("git", args, { cwd })).stdout;
}

export async function headSha(worktree: string): Promise<string> {
  return (await gitOut(worktree, ["rev-parse", "HEAD"])).trim();
}

export async function isDirty(worktree: string): Promise<boolean> {
  return (await gitOut(worktree, ["status", "--porcelain"])).trim() !== "";
}

async function pathExists(target: string): Promise<boolean> {
  return access(target).then(
    () => true,
    () => false,
  );
}

/** The real git, GitHub and SonarQube checks behind `reconcile`. */
export function createReconcileDeps(
  options: Pick<WorkflowOpsOptions, "target" | "repoDir" | "worktreeRoot" | "sonar" | "run">,
  warn: (message: string) => void = () => undefined,
): ReconcileDeps {
  const { target, repoDir } = options;
  return {
    worktreeRoot: options.worktreeRoot,
    fs: { exists: pathExists },
    git: {
      headSha,
      isDirty,
      findCommitWithTrailer,
      findRemoteBranch: (branch) => findRemoteBranch(repoDir, branch),
    },
    gh: { findPrByHead: (branch) => findPrByHead(target.repo, branch, options.run) },
    sonar: {
      getPullRequestAnalysis: (prNumber) => options.sonar.getPullRequestAnalysis(target.sonar_project, prNumber),
    },
    warn,
  };
}

/** Cognitive complexity of one file on the base branch and in the pull request; a side Sonar has no value for is undefined. */
async function fileComplexity(
  options: Pick<WorkflowOpsOptions, "target" | "sonar">,
  prNumber: number,
  filePath: string,
): Promise<FileComplexity> {
  const { target, sonar } = options;
  const component = `${target.sonar_project}:${filePath}`;
  const read = async (scope: { pullRequest?: number; branch?: string }): Promise<number | undefined> => {
    const value = (await sonar.getMeasures(component, ["cognitive_complexity"], scope))["cognitive_complexity"];
    return value === undefined || !Number.isFinite(Number(value)) ? undefined : Number(value);
  };
  const [base, head] = [await read({ branch: target.base_branch }), await read({ pullRequest: prNumber })];
  return { base, head };
}

/** Asks SonarQube again (never a cached list): is the issue still open on the target's project? */
async function isSonarIssueOpen(
  options: Pick<WorkflowOpsOptions, "target" | "sonar">,
  sonarIssueKey: string,
): Promise<boolean> {
  const { target, sonar } = options;
  const { types, max_severity: maxSeverity } = target.issue_filter;
  const open = await sonar.searchIssues(target.sonar_project, { types, maxSeverity });
  return open.some((issue) => issue.key === sonarIssueKey);
}

/** Binds the workflow's side effects to one target: its repo slug, Sonar project and verify settings. */
export function createWorkflowOps(options: WorkflowOpsOptions): WorkflowOps {
  const { target, repoDir, worktreeRoot, sonar, run } = options;
  return {
    loadFixContext: options.loadFixContext,
    ensureWorktree: (key, baseSha) => ensureWorktree(repoDir, key, baseSha, worktreeRoot),
    runSetup: (worktree, baseSha) =>
      ensureSetup(worktree, baseSha, target.setup, options.shouldStop ? { shuttingDown: options.shouldStop } : {}),
    resetWorktree,
    headSha,
    findAttemptCommit: (worktree, branch, key, baseSha, attempt) =>
      findCommitWithTrailer(worktree, branch, key, baseSha, attempt),
    commit: commitWithTrailers,
    changedFiles,
    runTirion: (opts) =>
      runTirion(options.tirionCommand === undefined ? opts : { command: options.tirionCommand, ...opts }, options.tirionDeps),
    runVerify,
    pushBranch,
    createPr: (input) => createPr(target.repo, input, run),
    mergePr: (prNumber, expectedHeadSha) => mergePr(target.repo, prNumber, expectedHeadSha, run),
    closePr: async (branch, comment) => {
      await closeOpenPr(target.repo, branch, comment, run);
    },
    isSonarIssueOpen: (record) => isSonarIssueOpen(options, record.sonarIssueKey),
    fetchBaseTip: () => fetchBaseTip(repoDir, target.base_branch),
    getLatestAnalysisRevision: () => sonar.getLatestAnalysisRevision(target.sonar_project),
    fileExistsAt: (ref, filePath) => fileExistsAt(repoDir, ref, filePath),
    baseStatus: (worktree) => baseStatus(worktree, target.base_branch),
    rebaseOnto,
    getPullRequestGate: (prNumber) => sonar.getPullRequestGate(target.sonar_project, prNumber),
    getPullRequestAnalysis: (prNumber) => sonar.getPullRequestAnalysis(target.sonar_project, prNumber),
    getFileComplexity: (prNumber, filePath) => fileComplexity(options, prNumber, filePath),
    getPullRequestIssues: (prNumber) =>
      sonar.searchIssues(target.sonar_project, {
        types: target.issue_filter.types,
        maxSeverity: "BLOCKER",
        pullRequest: prNumber,
      }),
  };
}
