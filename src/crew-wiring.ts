import { access } from "node:fs/promises";
import type { ModelProvider } from "@future-agi/omega-core";
import path from "node:path";
import { Budget, countUnknownRuns, DEFAULT_PRICE_TABLE, restoredMicros } from "./budget.js";
import type { ProofShiftConfig, TargetConfig } from "./config.js";
import type { CrewDeps, TargetRuntime } from "./crew.js";
import { createFixContextLoader, IssueDirectory } from "./crew-context.js";
import { CrewLedger, localDate } from "./crew-log.js";
import { blobSha, defaultRunner, type Runner } from "./git.js";
import { MemoryStore, type RecordStore } from "./memory-store.js";
import { retryingRunner } from "./retry.js";
import type { ScoutGit } from "./scout.js";
import { REPORT_METRICS, SonarClient } from "./sonar.js";
import { CheckpointStore, Ledger, type LedgerEvent } from "./store.js";
import { checkTirionRunnable } from "./tirion-preflight.js";
import { createTirionDeps, createTirionSandbox, DEFAULT_STATE_DIR, sweepOnStartup, type TirionDeps } from "./tirion.js";
import {
  createAnthropicTriageProvider,
  createTriager,
  excerptAround,
  FileTriageStore,
  MemoryTriageStore,
  type TriageMode,
} from "./triage.js";
import { createRulesTriageProvider } from "./triage-rules.js";
import { createReconcileDeps, createWorkflowOps } from "./workflow-ops.js";
import { repoDirFor, sandboxRootFor, worktreePathFor, worktreeRootFor } from "./worktree-path.js";
import { runIssue, type WorkflowDeps } from "./workflow.js";

/** The Sonar calls the crew makes. `SonarClient` is the real one; the plug-test fixture brings a fake. */
export type CrewSonar = Pick<
  SonarClient,
  "searchIssues" | "showRule" | "getPullRequestGate" | "getPullRequestAnalysis" | "getMeasures" | "getLatestAnalysisRevision" | "getBranchGate"
>;

/** Replaces the outside world: for the plug-test fixture and for tests. Unset means the real thing. */
export interface CrewOverrides {
  sonar?: CrewSonar;
  /** Stands in for `gh`. */
  gh?: Runner;
  /** Stands in for the `tirion` executable. */
  tirionCommand?: string;
  /** The model behind Triage. */
  triage?: ModelProvider;
}

export interface CrewWiringOptions {
  config: ProofShiftConfig;
  projectRoot: string;
  env: NodeJS.ProcessEnv;
  print: (line: string) => void;
  shouldStop: () => boolean;
  dryRun: boolean;
  /** Only this target (by name); all targets when undefined. */
  targetName?: string;
  verifyAll?: boolean;
  /** Who decides Triage: the Anthropic model (default) or the rule provider. */
  triage?: TriageMode;
  overrides?: CrewOverrides;
  now?: () => Date;
}

const DRY_RUN_SHA = "0".repeat(40);
const DRY_RUN_EXCERPT = "(code excerpt not read in a dry run)";
const noopLedger = { append: (): Promise<void> => Promise.resolve() };

function pickTargets(config: ProofShiftConfig, name: string | undefined): TargetConfig[] {
  if (name === undefined) return config.targets;
  const found = config.targets.filter((target) => target.name === name);
  if (found.length === 0) {
    throw new Error(`Unknown target "${name}"; the config has: ${config.targets.map((t) => t.name).join(", ")}`);
  }
  return found;
}

async function exists(target: string): Promise<boolean> {
  return access(target).then(
    () => true,
    () => false,
  );
}

async function inRepo(repoDir: string, file: string, args: readonly string[]): Promise<string> {
  return (await defaultRunner(file, args, { cwd: repoDir })).stdout;
}

/** The real git behind Scout: the clone is made when missing, and the base branch is fetched. */
function repoGit(target: TargetConfig, repoDir: string): ScoutGit {
  return {
    async baseSha() {
      if (!(await exists(path.join(repoDir, ".git")))) {
        await defaultRunner("gh", ["repo", "clone", target.repo, repoDir]);
      }
      await inRepo(repoDir, "git", ["fetch", "origin", target.base_branch]);
      return (await inRepo(repoDir, "git", ["rev-parse", `origin/${target.base_branch}`])).trim();
    },
    blobSha: (baseSha, filePath) => blobSha(repoDir, baseSha, filePath),
  };
}

/** Dry run: no clone, no fetch, no git at all. The keys it prints are placeholders. */
const dryRunGit: ScoutGit = {
  baseSha: () => Promise.resolve(DRY_RUN_SHA),
  blobSha: () => Promise.resolve("dry-run"),
};

interface Shared {
  options: CrewWiringOptions;
  sonar: CrewSonar;
  store: RecordStore;
  ledger: CrewLedger;
  stateDir: string;
  now: () => Date;
  /** One ledger `warning`: a retried network call. */
  warn: (detail: string) => Promise<void>;
}

/**
 * The Tirion dependencies of one target: the shared supervisor, and a sandbox whose root covers this target's
 * worktrees (a `worktree_dir` outside the project root gets its own root, not a wider shared one).
 */
export function tirionDepsForTarget(base: TirionDeps, projectRoot: string, target: TargetConfig): TirionDeps {
  return { ...base, sandbox: createTirionSandbox(sandboxRootFor(projectRoot, target)) };
}

function targetRuntime(shared: Shared, target: TargetConfig, sharedTirion: TirionDeps | undefined): TargetRuntime {
  const tirionDeps = sharedTirion === undefined ? undefined : tirionDepsForTarget(sharedTirion, shared.options.projectRoot, target);
  const { options, sonar } = shared;
  const repoDir = repoDirFor(options.projectRoot, target);
  const worktreeRoot = worktreeRootFor(options.projectRoot, target);
  const directory = new IssueDirectory(target, sonar);
  const remembering = {
    searchIssues: async (...args: Parameters<SonarClient["searchIssues"]>) => {
      const issues = await sonar.searchIssues(...args);
      directory.remember(issues);
      return issues;
    },
  };
  const loadFixContext = createFixContextLoader({
    target,
    directory,
    sonar,
    rootFor: async (record) => {
      const worktree = worktreePathFor(options.projectRoot, target, record.key);
      return (await exists(worktree)) ? worktree : repoDir;
    },
  });
  const { gh: ghOverride, tirionCommand } = options.overrides ?? {};
  // `gh` talks to GitHub over the network: a dropped connection is retried, and each retry is logged.
  const gh = retryingRunner(ghOverride ?? defaultRunner, { onRetry: shared.warn });
  const opsOptions = {
    target,
    repoDir,
    worktreeRoot,
    sonar,
    loadFixContext,
    ...(tirionDeps ? { tirionDeps } : {}),
    ...(gh ? { run: gh } : {}),
    shouldStop: options.shouldStop,
    ...(tirionCommand ? { tirionCommand } : {}),
  };
  const { pacing, max_retries_per_issue: maxRetries } = options.config;
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const [pollMs, timeoutMs] = [pacing.sonar_poll_seconds * 1000, pacing.sonar_timeout_minutes * 60_000];
  const workflow: WorkflowDeps = {
    target,
    maxRetries,
    sonarPollMs: pollMs,
    sonarTimeoutMs: timeoutMs,
    ...(options.verifyAll === undefined ? {} : { verifyAll: options.verifyAll }),
    shouldStop: options.shouldStop,
    projectRoot: options.projectRoot,
    stateDir: shared.stateDir,
    ops: createWorkflowOps(opsOptions),
    store: shared.store,
    ledger: shared.ledger,
    reconcile: createReconcileDeps(opsOptions, (message) => options.print(`warning: ${message}`)),
    now: shared.now,
    sleep,
  };
  return {
    target,
    scout: {
      sonar: remembering,
      git: options.dryRun ? dryRunGit : repoGit(target, repoDir),
      // A dry run never fetches, so there is no base tip to wait for.
      ...(options.dryRun ? {} : { analysis: { source: sonar, pollMs, timeoutMs, sleep } }),
      closePr: (branch, comment) => (options.dryRun ? Promise.resolve() : workflow.ops.closePr(branch, comment)),
    },
    triageContext: async (record) => {
      const issue = await directory.find(record);
      if (options.dryRun) return { message: issue.message, type: issue.type, excerpt: DRY_RUN_EXCERPT };
      const source = await inRepo(repoDir, "git", ["show", `${record.baseSha}:${record.filePath}`]);
      return { message: issue.message, type: issue.type, excerpt: excerptAround(source, record.line) };
    },
    reconcile: workflow.reconcile,
    workflow,
    measures: () => sonar.getMeasures(target.sonar_project, REPORT_METRICS),
    qualityGate: async () => (await sonar.getBranchGate(target.sonar_project, target.base_branch)).status,
  };
}

export const NO_MODEL_KEY_ERROR =
  "ANTHROPIC_API_KEY is not set; model triage needs it (see the example env file). " +
  "Add a key, or run with `--triage rules` for the deterministic rule-based Triage.";

interface TriageSetup {
  provider: ModelProvider;
  mode: TriageMode;
}

/** `rules` is the rule provider; `model` is Anthropic, and an error when no key is set (never a silent stand-in). */
function triageSetup(options: CrewWiringOptions, targets: readonly TargetConfig[]): TriageSetup {
  const mode = options.triage ?? "model";
  if (options.overrides?.triage !== undefined) return { provider: options.overrides.triage, mode };
  if (mode === "rules") return { provider: createRulesTriageProvider(targets), mode };
  const real = createAnthropicTriageProvider(options.env);
  if (real === undefined) throw new Error(NO_MODEL_KEY_ERROR);
  return { provider: real, mode };
}

/** Builds the crew's real dependencies: stores, ledger, budget, Triage model, and one runtime per target. */
export async function createCrewDeps(options: CrewWiringOptions): Promise<CrewDeps> {
  const chosen = pickTargets(options.config, options.targetName);
  const triage = triageSetup(options, chosen);
  const now = options.now ?? (() => new Date());
  const stateDir = path.join(options.projectRoot, DEFAULT_STATE_DIR);
  const store: RecordStore = options.dryRun ? new MemoryStore() : new CheckpointStore(path.join(stateDir, "checkpoints"));
  const sink = options.dryRun ? noopLedger : new Ledger(options.projectRoot, localDate(now()));
  const earlier: LedgerEvent[] = options.dryRun ? [] : await (sink as Ledger).read();
  const budget = new Budget(options.config.budget_usd, restoredMicros(earlier), DEFAULT_PRICE_TABLE, countUnknownRuns(earlier));
  const ledger = new CrewLedger({
    sink,
    print: options.print,
    lookup: (key) => store.load(key),
    observe: (event) => budget.observe(event),
  });
  const warn = (detail: string): Promise<void> => ledger.append({ ts: now().toISOString(), agent: "crew", kind: "warning", detail });
  const sonar = options.overrides?.sonar ?? new SonarClient({ token: options.env["SONAR_TOKEN"] ?? "", onRetry: warn });
  const shared: Shared = { options, sonar, store, ledger, stateDir, now, warn };
  const tirionDeps = options.dryRun ? undefined : createTirionDeps(options.projectRoot);
  return {
    targets: chosen.map((target) => targetRuntime(shared, target, tirionDeps)),
    store,
    triageStore: options.dryRun ? new MemoryTriageStore() : new FileTriageStore(path.join(stateDir, "triage")),
    triager: createTriager(budget.wrap(triage.provider), triage.mode),
    budget,
    ledger,
    print: options.print,
    now,
    shouldStop: options.shouldStop,
    sweep: () => (tirionDeps === undefined ? Promise.resolve([]) : sweepOnStartup(tirionDeps.supervisor)),
    runIssue,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    preflight: () => checkTirionRunnable(options.overrides?.tirionCommand === undefined ? {} : { command: options.overrides.tirionCommand }),
  };
}
