import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chargedMicros } from "../src/budget.js";
import { parseConfig } from "../src/config.js";
import type { PrInfo } from "../src/git.js";
import { reconcile } from "../src/reconcile.js";
import type { GateStatus, SonarIssue } from "../src/sonar.js";
import { RESOLVED_UPSTREAM } from "../src/retire.js";
import type { IssueRecord } from "../src/state.js";
import type { LedgerEvent } from "../src/store.js";
import type { TirionExitClass, TirionRunResult } from "../src/tirion.js";
import type { VerifyItemResult, VerifyOutcome } from "../src/verify.js";
import {
  artifactsFile,
  loadOmegaCheckpoint,
  omegaCheckpointFile,
  runIssue,
  writeJsonAtomic,
  type WorkflowDeps,
  type WorkflowOps,
} from "../src/workflow.js";

const KEY = "abc1234567";
const BASE = "b".repeat(40);
const ROOT = "/wt";

const TARGET = parseConfig({
  targets: [
    {
      name: "timber",
      repo: "owner/timber",
      sonar_project: "owner_timber",
      verify_cpu: ["npm run lint", { cmd: "make gate", mode: "no-regression" }],
    },
  ],
}).targets[0]!;

function queued(extra: Partial<IssueRecord> = {}): IssueRecord {
  return {
    key: KEY,
    target: "timber",
    sonarIssueKey: "AX1",
    rule: "typescript:S2871",
    severity: "CRITICAL",
    filePath: "pkg/src/a.ts",
    line: 3,
    baseSha: BASE,
    state: "QUEUED",
    attempt: 0,
    tirionSessionId: `ps-${KEY}`,
    branch: `proofshift/${KEY}`,
    history: [],
    ...extra,
  };
}

function sha(n: number): string {
  return `c${n}`.padEnd(40, "0");
}

function tirionResult(cls: TirionExitClass = "ok", extra: Partial<TirionRunResult> = {}): TirionRunResult {
  return {
    class: cls,
    exitCode: cls === "ok" ? 0 : 1,
    sessionId: `ps-${KEY}`,
    tirionSessionId: "sess_1",
    usdMicros: 90_000,
    finalText: "done",
    structured: { changed_files: ["pkg/src/a.ts"], summary: "sort with a comparator", behavior_risk: "none" },
    ...extra,
  };
}

function verifyResult(ok: boolean): VerifyItemResult {
  return {
    cmd: "npm run lint",
    mode: "pass",
    exitCode: ok ? 0 : 1,
    durationMs: 1200,
    outputTail: ok ? "clean" : "1 problem",
    ok,
    ...(ok ? {} : { reason: "exit code 1" }),
  };
}

function verifyOutcome(ok: boolean): VerifyOutcome {
  return { ok, results: [verifyResult(ok)], skipped: [] };
}

/** One TirionRunResult plus whether it leaves a diff in the worktree. */
interface TirionStep {
  result: TirionRunResult;
  diff: boolean;
}

interface World {
  exists: boolean;
  head: string;
  pendingDiff: boolean;
  commits: { attempt: number; sha: string }[];
  pushed: number;
  pr: PrInfo | undefined;
  prState: string;
  changed: string[];
  tirionSteps: TirionStep[];
  verifyOutcomes: VerifyOutcome[];
  /** The gate verdict for a given head sha. */
  gateFor: (head: string) => GateStatus;
  /** Number of polls that still answer with the previous analysis. */
  staleAnalysisPolls: number;
  saved: IssueRecord[];
  ledger: LedgerEvent[];
  clock: number;
  sleeps: number[];
  /** Is the record's Sonar issue still open? */
  sonarOpen: boolean;
  /** Where `origin/main` is, and where the branch forked from it. */
  mainTip: string;
  mergeBase: string;
  /** Where `origin/main` is when `prepare` fetches it, before the worktree exists. */
  queuedTip: string;
  /** What SonarQube answers, poll by poll, for the latest analysis of the base branch (the last one for ever). */
  analysisRevisions: (string | undefined)[];
  /** Does the record's file exist at that tip? */
  fileAtTip: boolean;
  /** The next rebase stops on a conflict. */
  rebaseConflict: boolean;
  rebases: string[];
  closedPrs: { branch: string; comment: string }[];
}

function makeWorld(): World {
  return {
    exists: false,
    head: BASE,
    pendingDiff: false,
    commits: [],
    pushed: 0,
    pr: undefined,
    prState: "OPEN",
    changed: ["pkg/src/a.ts"],
    tirionSteps: [],
    verifyOutcomes: [],
    gateFor: () => "OK",
    staleAnalysisPolls: 0,
    saved: [],
    ledger: [],
    clock: Date.parse("2026-12-22T20:00:00Z"),
    sleeps: [],
    sonarOpen: true,
    mainTip: BASE,
    mergeBase: BASE,
    queuedTip: BASE,
    analysisRevisions: [BASE],
    fileAtTip: true,
    rebaseConflict: false,
    rebases: [],
    closedPrs: [],
  };
}

const ISSUE: SonarIssue = {
  key: "AX1",
  rule: "typescript:S2871",
  severity: "CRITICAL",
  type: "BUG",
  component: "p:pkg/src/a.ts",
  filePath: "pkg/src/a.ts",
  line: 3,
  message: "Provide a compare function",
  status: "OPEN",
};

interface Fakes {
  deps: WorkflowDeps;
  world: World;
  ops: { [K in keyof WorkflowOps]-?: ReturnType<typeof vi.fn<NonNullable<WorkflowOps[K]>>> };
}

let stateDir: string;

function makeFakes(world: World, overrides: Partial<WorkflowDeps> = {}): Fakes {
  const nextTirion = (): TirionStep => world.tirionSteps.shift() ?? { result: tirionResult(), diff: true };
  const ops = {
    loadFixContext: vi.fn<WorkflowOps["loadFixContext"]>(async () => ({
      issue: ISSUE,
      rule: { key: "typescript:S2871", name: "Compare function", htmlDesc: "<p>Use one.</p>" },
      target: { pkg: "pkg" },
      allowedPaths: ["pkg/src/a.ts", "pkg/test/**"],
    })),
    ensureWorktree: vi.fn<WorkflowOps["ensureWorktree"]>(async (key) => {
      world.exists = true;
      return path.resolve(ROOT, key);
    }),
    runSetup: vi.fn<WorkflowOps["runSetup"]>(async () => ({ status: "skipped" })),
    resetWorktree: vi.fn<WorkflowOps["resetWorktree"]>(async () => {
      world.head = BASE;
      world.commits = [];
    }),
    headSha: vi.fn<WorkflowOps["headSha"]>(async () => world.head),
    findAttemptCommit: vi.fn<WorkflowOps["findAttemptCommit"]>(
      async (_wt, _branch, _key, _base, attempt) => world.commits.find((c) => c.attempt === attempt)?.sha,
    ),
    commit: vi.fn<WorkflowOps["commit"]>(async (_wt, info) => {
      if (!world.pendingDiff) return undefined;
      world.pendingDiff = false;
      const commit = { attempt: info.attempt, sha: sha(world.commits.length + 1) };
      world.commits.push(commit);
      world.head = commit.sha;
      return commit.sha;
    }),
    changedFiles: vi.fn<WorkflowOps["changedFiles"]>(async () => world.changed),
    runTirion: vi.fn<WorkflowOps["runTirion"]>(async () => {
      const step = nextTirion();
      world.pendingDiff = step.diff;
      return step.result;
    }),
    runVerify: vi.fn<WorkflowOps["runVerify"]>(async () => world.verifyOutcomes.shift() ?? verifyOutcome(true)),
    pushBranch: vi.fn<WorkflowOps["pushBranch"]>(async () => {
      world.pushed += 1;
    }),
    createPr: vi.fn<WorkflowOps["createPr"]>(async () => {
      world.pr = {
        number: 7,
        headRefOid: world.head,
        state: world.prState,
        url: "https://example.test/pr/7",
      };
      return world.pr;
    }),
    mergePr: vi.fn<WorkflowOps["mergePr"]>(async () => {
      if (world.pr) world.pr = { ...world.pr, state: "MERGED" };
      return "merged";
    }),
    closePr: vi.fn<WorkflowOps["closePr"]>(async (branch, comment) => {
      world.closedPrs.push({ branch, comment });
      if (world.pr?.state === "OPEN") world.pr = { ...world.pr, state: "CLOSED" };
    }),
    isSonarIssueOpen: vi.fn<WorkflowOps["isSonarIssueOpen"]>(async () => world.sonarOpen),
    fetchBaseTip: vi.fn<WorkflowOps["fetchBaseTip"]>(async () => world.queuedTip),
    getLatestAnalysisRevision: vi.fn<WorkflowOps["getLatestAnalysisRevision"]>(async () =>
      world.analysisRevisions.length > 1 ? world.analysisRevisions.shift() : world.analysisRevisions[0],
    ),
    fileExistsAt: vi.fn<WorkflowOps["fileExistsAt"]>(async () => world.fileAtTip),
    baseStatus: vi.fn<WorkflowOps["baseStatus"]>(async () => ({ tip: world.mainTip, mergeBase: world.mergeBase })),
    rebaseOnto: vi.fn<WorkflowOps["rebaseOnto"]>(async (_wt, onto) => {
      if (world.rebaseConflict) return "conflict";
      world.rebases.push(onto);
      world.mergeBase = onto;
      world.head = sha(50 + world.rebases.length);
      return "clean";
    }),
    getPullRequestGate: vi.fn<WorkflowOps["getPullRequestGate"]>(async () => ({
      status: world.gateFor(world.pr?.headRefOid ?? ""),
      conditions: [
        { status: world.gateFor(world.pr?.headRefOid ?? "") === "ERROR" ? "ERROR" : "OK", metricKey: "new_reliability_rating", comparator: "GT", errorThreshold: "1", actualValue: "2" },
        { status: "OK", metricKey: "new_coverage" },
      ],
    })),
    getPullRequestAnalysis: vi.fn<WorkflowOps["getPullRequestAnalysis"]>(async () => {
      const head = world.pr?.headRefOid ?? "";
      const commitSha = world.staleAnalysisPolls > 0 ? "old".padEnd(40, "0") : head;
      world.staleAnalysisPolls = Math.max(0, world.staleAnalysisPolls - 1);
      return { gateStatus: world.gateFor(head), commitSha, analysisDate: undefined };
    }),
    getFileComplexity: vi.fn<NonNullable<WorkflowOps["getFileComplexity"]>>(async () => ({ base: 12, head: 9 })),
    getPullRequestIssues: vi.fn<WorkflowOps["getPullRequestIssues"]>(async () => [
      { ...ISSUE, key: "AX9", rule: "typescript:S1000", severity: "MAJOR", message: "New smell" },
    ]),
  };
  const deps: WorkflowDeps = {
    target: TARGET,
    maxRetries: 2,
    sonarPollMs: 30_000,
    sonarTimeoutMs: 20 * 60_000,
    projectRoot: stateDir,
    stateDir,
    ops,
    store: {
      save: async (record) => {
        world.saved.push(structuredClone(record));
      },
    },
    ledger: {
      append: async (event) => {
        world.ledger.push(event);
      },
    },
    reconcile: {
      worktreeRoot: ROOT,
      fs: { exists: async () => world.exists },
      git: {
        headSha: async () => world.head,
        isDirty: async () => false,
        findCommitWithTrailer: async () => world.commits.at(-1)?.sha,
        findRemoteBranch: async () => (world.pushed > 0 ? world.head : undefined),
      },
      gh: { findPrByHead: async () => world.pr },
      sonar: {
        getPullRequestAnalysis: async () => ({
          gateStatus: world.gateFor(world.pr?.headRefOid ?? ""),
          commitSha: world.pr?.headRefOid ?? "",
          analysisDate: undefined,
        }),
      },
      warn: () => undefined,
    },
    now: () => new Date(world.clock),
    sleep: async (ms) => {
      world.sleeps.push(ms);
      world.clock += ms;
    },
    ...overrides,
  };
  return { deps, world, ops };
}

function lastSaved(world: World): IssueRecord {
  const record = world.saved.at(-1);
  if (record === undefined) throw new Error("nothing saved");
  return record;
}

function transitions(world: World): string[] {
  return world.ledger.filter((e) => e.kind === "transition").map((e) => `${e.from}>${e.to}`);
}

beforeEach(() => {
  stateDir = mkdtempSync(path.join(tmpdir(), "ps-workflow-"));
});

afterEach(() => {
  rmSync(stateDir, { recursive: true, force: true });
});

describe("runIssue happy path", () => {
  it("reaches MERGED and calls Tirion once", async () => {
    const f = makeFakes(makeWorld());
    const result = await runIssue(queued(), f.deps);
    expect(result).toMatchObject({ status: "succeeded", resumed: false });
    expect(result.record.state).toBe("MERGED");
    expect(result.record).toMatchObject({ prNumber: 7, headSha: sha(1), attempt: 0 });
    expect(lastSaved(f.world)).toEqual(result.record);
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(f.ops.pushBranch).toHaveBeenCalledTimes(1);
    expect(f.ops.createPr).toHaveBeenCalledTimes(1);
    expect(f.ops.mergePr).toHaveBeenCalledWith(7, sha(1));
    expect(transitions(f.world)).toEqual([
      "QUEUED>WORKTREE_READY",
      "WORKTREE_READY>TIRION_RUNNING",
      "TIRION_RUNNING>LOCAL_VERIFIED",
      "LOCAL_VERIFIED>PR_OPEN",
      "PR_OPEN>SONAR_PENDING",
      "SONAR_PENDING>GATE_PASSED",
      "GATE_PASSED>MERGED",
    ]);
  });

  it("sends Tirion the session id and the fix prompt, and commits with attempt 1", async () => {
    const f = makeFakes(makeWorld());
    await runIssue(queued(), f.deps);
    const options = f.ops.runTirion.mock.calls[0]![0];
    expect(options.sessionId).toBe(`ps-${KEY}`);
    expect(options.worktree).toBe(path.resolve(ROOT, KEY));
    expect(options.task).toContain("Rule: typescript:S2871");
    expect(options.task).toContain("npm --prefix pkg test");
    expect(options.task).not.toContain("failed");
    expect(f.ops.commit.mock.calls[0]![1]).toMatchObject({ key: KEY, attempt: 1, issueKey: "AX1", rule: "typescript:S2871" });
  });

  it("runs the behavior gate with the package as workspace and shows the table in the PR body", async () => {
    const f = makeFakes(makeWorld());
    f.world.verifyOutcomes = [verifyOutcome(true)];
    await runIssue(queued(), f.deps);
    const [, items, options] = f.ops.runVerify.mock.calls[0]!;
    expect(items).toBe(TARGET.verify_cpu);
    expect(options).toMatchObject({ key: KEY, baseSha: BASE, vars: { workspace: "pkg" }, all: false });
    expect(options.baselineDir).toBe(path.join(stateDir, "baselines"));
    const pr = f.ops.createPr.mock.calls[0]![0];
    expect(pr).toMatchObject({ branch: `proofshift/${KEY}`, base: "main" });
    expect(pr.title).toBe("fix(typescript:S2871): sort with a comparator");
    expect(pr.body).toContain("`npm run lint`");
    expect(pr.body).toContain("Provide a compare function");
    expect(pr.body).toContain("sort with a comparator");
    expect(pr.body).toContain(`ProofShift-Key: ${KEY}`);
  });

  it("saves the record and a ledger event after every step, and the Omega checkpoint to disk", async () => {
    const f = makeFakes(makeWorld());
    await runIssue(queued(), f.deps);
    const steps = f.world.ledger.filter((e) => e.kind === "step").map((e) => e.detail.split(" ")[0]);
    expect(steps).toEqual(["prepare", "fix", "verify", "pr", "gate", "merge"]);
    expect(f.world.ledger.find((e) => e.kind === "tirion")?.detail).toContain("usdMicros=90000");
    expect(existsSync(omegaCheckpointFile(stateDir, KEY))).toBe(true);
    expect(existsSync(`${omegaCheckpointFile(stateDir, KEY)}.tmp`)).toBe(false);
    const artifacts = JSON.parse(readFileSync(artifactsFile(stateDir, KEY), "utf8")) as { tirion: { summary: string } };
    expect(artifacts.tirion.summary).toBe("sort with a comparator");
  });

  it("logs what the morning report reads: the gate verdict, the file's complexity and the defect counts", async () => {
    const f = makeFakes(makeWorld());
    const judged: VerifyItemResult = {
      ...verifyResult(true),
      mode: "no-regression",
      head: { count: 8, lines: [] },
      baseline: { count: 8, lines: [], cmd: "make gate", baseSha: BASE, exitCode: 1, recordedAt: "t" },
    };
    f.world.verifyOutcomes = [{ ok: true, results: [verifyResult(true), judged], skipped: [] }];
    await runIssue(queued(), f.deps);
    const detail = (kind: string): string | undefined => f.world.ledger.find((e) => e.kind === kind)?.detail;
    expect(detail("verify")).toBe("pass: 2/2 commands ok, 0 skipped defects=8->8");
    expect(detail("gate")).toBe("pr=7 status=OK failed=none");
    expect(detail("complexity")).toBe("pr=7 file=pkg/src/a.ts base=12 head=9");
    expect(f.ops.getFileComplexity).toHaveBeenCalledWith(7, "pkg/src/a.ts");
  });

  it("names the failed conditions in the gate event, and logs no complexity Sonar has no value for", async () => {
    const world = makeWorld();
    world.gateFor = (head) => (head === sha(1) ? "ERROR" : "OK");
    const f = makeFakes(world);
    f.ops.getFileComplexity.mockResolvedValue({ base: 12, head: undefined });
    await runIssue(queued(), f.deps);
    const gates = world.ledger.filter((e) => e.kind === "gate").map((e) => e.detail);
    expect(gates).toEqual(["pr=7 status=ERROR failed=new_reliability_rating", "pr=7 status=OK failed=none"]);
    expect(world.ledger.some((e) => e.kind === "complexity")).toBe(false);
  });

  it("does not let a failing complexity lookup stop the issue", async () => {
    const f = makeFakes(makeWorld());
    f.ops.getFileComplexity.mockRejectedValue(new Error("HTTP 404"));
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("MERGED");
    expect(f.world.ledger.some((e) => e.kind === "complexity")).toBe(false);
  });

  it("waits for the analysis of the pushed head before reading the gate", async () => {
    const world = makeWorld();
    world.staleAnalysisPolls = 2;
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("MERGED");
    expect(world.sleeps).toEqual([30_000, 30_000]);
  });
});

describe("per-target setup", () => {
  const withSetup = { ...TARGET, setup: ["npm ci"] };

  it("does not call setup for a target without a setup list", async () => {
    const f = makeFakes(makeWorld());
    await runIssue(queued(), f.deps);
    expect(f.ops.runSetup).not.toHaveBeenCalled();
  });

  it("runs setup after the worktree is created and before it is ready", async () => {
    const f = makeFakes(makeWorld(), { target: withSetup });
    f.ops.runSetup.mockResolvedValueOnce({ status: "ran", commands: 1 });
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("MERGED");
    expect(f.ops.runSetup).toHaveBeenCalledWith(path.resolve(ROOT, KEY), BASE);
    const order = [f.ops.ensureWorktree, f.ops.runSetup].map((op) => op.mock.invocationCallOrder[0]!);
    expect(order[0]).toBeLessThan(order[1]!);
    expect(f.world.ledger.some((e) => e.kind === "setup" && e.detail === "1 setup command(s) ok")).toBe(true);
  });

  it("refuses the issue when setup fails, keeping the output tail in the ledger", async () => {
    const f = makeFakes(makeWorld(), { target: withSetup });
    f.ops.runSetup.mockResolvedValueOnce({ status: "failed", cmd: "npm ci", output: "ERR! network" });
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "setup failed: npm ci" });
    expect(f.ops.runTirion).not.toHaveBeenCalled();
    const logged = f.world.ledger.find((e) => e.kind === "setup");
    expect(logged?.detail).toContain("ERR! network");
  });
});

describe("a signal is an interruption, not a refusal", () => {
  const withSetup = { ...TARGET, setup: ["npm ci"] };

  it("leaves the record QUEUED, logs it and runs no later step when setup was interrupted", async () => {
    const f = makeFakes(makeWorld(), { target: withSetup });
    f.ops.runSetup.mockResolvedValueOnce({ status: "interrupted", cmd: "npm ci" });
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("QUEUED");
    expect(result.record.refusedReason).toBeUndefined();
    expect(f.world.ledger.some((e) => e.detail === "setup interrupted: npm ci")).toBe(true);
    expect(f.world.ledger.some((e) => e.kind === "transition")).toBe(false);
    expect(f.ops.runTirion).not.toHaveBeenCalled();
  });

  it("does not move a WORKTREE_READY record on when setup was interrupted", async () => {
    const f = makeFakes(makeWorld(), { target: withSetup });
    f.ops.runSetup.mockResolvedValueOnce({ status: "interrupted", cmd: "npm ci" });
    const result = await runIssue(queued({ state: "WORKTREE_READY" }), f.deps);
    expect(result.record.state).toBe("WORKTREE_READY");
    expect(f.ops.runTirion).not.toHaveBeenCalled();
  });

  it("still refuses a real setup failure", async () => {
    const f = makeFakes(makeWorld(), { target: withSetup, shouldStop: () => false });
    f.ops.runSetup.mockResolvedValueOnce({ status: "failed", cmd: "npm ci", output: "ERR!" });
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "setup failed: npm ci" });
  });

  function interruptedOutcome(): VerifyOutcome {
    const result = { ...verifyResult(false), exitCode: 143, reason: "exit code 143", interrupted: true };
    return { ok: false, results: [result], skipped: [] };
  }

  it("does not refuse, retry or push when a verify command was killed during shutdown", async () => {
    const world = makeWorld();
    world.verifyOutcomes = [interruptedOutcome()];
    const f = makeFakes(world, { shouldStop: () => true });
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "TIRION_RUNNING", attempt: 0 });
    expect(result.record.refusedReason).toBeUndefined();
    expect(world.ledger.some((e) => e.detail === "verify interrupted: npm run lint")).toBe(true);
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(f.ops.pushBranch).not.toHaveBeenCalled();
  });

  it("counts the same outcome as a failed attempt when the crew is not shutting down", async () => {
    const world = makeWorld();
    world.verifyOutcomes = [interruptedOutcome()];
    const f = makeFakes(world, { shouldStop: () => false });
    await runIssue(queued(), f.deps);
    expect(transitions(world)).toContain("TIRION_RUNNING>LOCAL_VERIFY_FAILED");
  });
});

describe("runIssue is idempotent", () => {
  it("does nothing for a MERGED or REFUSED record", async () => {
    for (const state of ["MERGED", "REFUSED"] as const) {
      const f = makeFakes(makeWorld());
      const record = queued({ state, prNumber: 7 });
      const result = await runIssue(record, f.deps);
      expect(result).toEqual({ record, status: "skipped", resumed: false });
      for (const op of Object.values(f.ops)) expect(op).not.toHaveBeenCalled();
      expect(f.world.saved).toEqual([]);
      expect(f.world.ledger).toEqual([]);
    }
  });

  it("does nothing when run again after a merge", async () => {
    const f = makeFakes(makeWorld());
    const first = await runIssue(queued(), f.deps);
    const calls = f.ops.runTirion.mock.calls.length;
    const events = f.world.ledger.length;
    const again = await runIssue(first.record, f.deps);
    expect(again.status).toBe("skipped");
    expect(f.ops.runTirion.mock.calls.length).toBe(calls);
    expect(f.ops.mergePr).toHaveBeenCalledTimes(1);
    expect(f.world.ledger).toHaveLength(events);
  });

  it("resumes from the checkpoint after fix without calling Tirion again", async () => {
    const f = makeFakes(makeWorld());
    f.ops.runVerify.mockRejectedValueOnce(new Error("power cut"));
    const crashed = await runIssue(queued(), f.deps);
    expect(crashed.status).toBe("failed");
    expect(crashed.record.state).toBe("TIRION_RUNNING");
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);

    const resumed = await runIssue(lastSaved(f.world), f.deps);
    expect(resumed).toMatchObject({ status: "succeeded", resumed: true });
    expect(resumed.record.state).toBe("MERGED");
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(f.ops.commit).toHaveBeenCalledTimes(1);
    expect(f.ops.runVerify).toHaveBeenCalledTimes(2);
    expect(f.ops.createPr).toHaveBeenCalledTimes(1);
  });

  it("re-runs a fix step that crashed after the commit without running Tirion again", async () => {
    const f = makeFakes(makeWorld());
    f.ops.changedFiles.mockRejectedValueOnce(new Error("power cut"));
    const crashed = await runIssue(queued(), f.deps);
    expect(crashed.status).toBe("failed");
    expect(f.world.commits).toHaveLength(1);

    const resumed = await runIssue(lastSaved(f.world), f.deps);
    expect(resumed.record.state).toBe("MERGED");
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(f.ops.commit).toHaveBeenCalledTimes(1);
    expect(f.world.commits).toHaveLength(1);
  });

  it("does not open a second PR or merge twice when the merge step is re-run", async () => {
    const f = makeFakes(makeWorld());
    f.ops.mergePr.mockRejectedValueOnce(new Error("network"));
    const crashed = await runIssue(queued(), f.deps);
    expect(crashed.status).toBe("failed");
    expect(crashed.error).toBe("network");
    expect(crashed.record.state).toBe("GATE_PASSED");
    const resumed = await runIssue(lastSaved(f.world), f.deps);
    expect(resumed.record.state).toBe("MERGED");
    expect(f.ops.pushBranch).toHaveBeenCalledTimes(1);
    expect(f.ops.createPr).toHaveBeenCalledTimes(1);
    expect(f.ops.mergePr).toHaveBeenCalledTimes(2);
  });

  it("starts fresh when the saved checkpoint has nothing left to run", async () => {
    const f = makeFakes(makeWorld());
    await runIssue(queued(), f.deps);
    expect(await loadOmegaCheckpoint(omegaCheckpointFile(stateDir, KEY))).toBeUndefined();
  });

  it("recreates a worktree that vanished before the fix", async () => {
    const f = makeFakes(makeWorld());
    const record = queued({ state: "WORKTREE_READY" });
    const result = await runIssue(record, f.deps);
    expect(result.record.state).toBe("MERGED");
    expect(f.ops.ensureWorktree).toHaveBeenCalledTimes(1);
  });

  it("adopts a PR that someone merged meanwhile", async () => {
    const world = makeWorld();
    world.prState = "MERGED";
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", prNumber: 7 });
    expect(f.ops.mergePr).not.toHaveBeenCalled();
    expect(transitions(world).slice(-4)).toEqual([
      "LOCAL_VERIFIED>PR_OPEN",
      "PR_OPEN>SONAR_PENDING",
      "SONAR_PENDING>GATE_PASSED",
      "GATE_PASSED>MERGED",
    ]);
  });
});

describe("retries", () => {
  it("retries once after a gate ERROR, tells Tirion why, then merges", async () => {
    const world = makeWorld();
    world.gateFor = (head) => (head === sha(1) ? "ERROR" : "OK");
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("MERGED");
    expect(result.record.attempt).toBe(1);
    expect(result.record.headSha).toBe(sha(2));
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
    const retryTask = f.ops.runTirion.mock.calls[1]![0].task;
    expect(retryTask).toContain("quality gate failed");
    expect(retryTask).toContain("new_reliability_rating");
    expect(retryTask).toContain("typescript:S1000");
    expect(f.ops.commit.mock.calls.map(([, info]) => info.attempt)).toEqual([1, 2]);
    expect(f.ops.pushBranch).toHaveBeenCalledTimes(2);
    expect(f.ops.createPr).toHaveBeenCalledTimes(2);
    expect(f.ops.mergePr).toHaveBeenCalledWith(7, sha(2));
    expect(transitions(world)).toContain("SONAR_PENDING>GATE_FAILED");
    expect(transitions(world)).toContain("GATE_FAILED>TIRION_RUNNING");
  });

  it("retries after a failed behavior gate with the failing output", async () => {
    const world = makeWorld();
    world.verifyOutcomes = [verifyOutcome(false), verifyOutcome(true)];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 1 });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
    const retryTask = f.ops.runTirion.mock.calls[1]![0].task;
    expect(retryTask).toContain("failed the local behavior checks");
    expect(retryTask).toContain("1 problem");
    expect(f.ops.pushBranch).toHaveBeenCalledTimes(1);
  });

  it("refuses when the retries are exhausted", async () => {
    const world = makeWorld();
    world.verifyOutcomes = [verifyOutcome(false), verifyOutcome(false), verifyOutcome(false)];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "retries exhausted", attempt: 2 });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
    expect(f.ops.pushBranch).not.toHaveBeenCalled();
    expect(f.ops.createPr).not.toHaveBeenCalled();
    expect(f.ops.mergePr).not.toHaveBeenCalled();
  });

  it("refuses a gate that could not run, without calling Tirion again or counting an attempt", async () => {
    const world = makeWorld();
    const error = "baseline broken: Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@sentry/node'";
    world.verifyOutcomes = [{ ok: false, results: [{ ...verifyResult(false), error, reason: error }], skipped: [], error }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({
      state: "REFUSED",
      attempt: 0,
      refusedReason: `behavior gate could not run: ${error}`,
    });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(f.ops.runVerify).toHaveBeenCalledTimes(1);
    expect(transitions(world)).not.toContain("TIRION_RUNNING>LOCAL_VERIFY_FAILED");
    expect(world.ledger.find((e) => e.kind === "verify")?.detail).toMatch(/^error: /);
    expect(f.ops.pushBranch).not.toHaveBeenCalled();
  });

  it("refuses after gate failures once the retries are used up", async () => {
    const world = makeWorld();
    world.gateFor = () => "ERROR";
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "retries exhausted", attempt: 2 });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
    expect(f.ops.mergePr).not.toHaveBeenCalled();
  });

  it("refuses at the first failure when no retry is allowed", async () => {
    const world = makeWorld();
    world.verifyOutcomes = [verifyOutcome(false)];
    const f = makeFakes(world, { maxRetries: 0 });
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("REFUSED");
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
  });

  it("refuses when the gate never answers in time", async () => {
    const world = makeWorld();
    world.gateFor = () => "NONE";
    const f = makeFakes(world, { sonarTimeoutMs: 90_000 });
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "SonarQube gate timed out" });
    expect(world.sleeps).toEqual([30_000, 30_000, 30_000]);
    expect(f.ops.mergePr).not.toHaveBeenCalled();
  });
});

describe("refusals", () => {
  it("refuses an out-of-scope diff and lists the files", async () => {
    const world = makeWorld();
    world.changed = ["pkg/src/a.ts", "pkg/src/b.ts", ".github/workflows/ci.yml"];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("REFUSED");
    expect(result.record.refusedReason).toBe("out-of-scope changes: pkg/src/b.ts, .github/workflows/ci.yml");
    expect(f.ops.runVerify).not.toHaveBeenCalled();
    expect(f.ops.pushBranch).not.toHaveBeenCalled();
  });

  it("allows the test files the context names", async () => {
    const world = makeWorld();
    world.changed = ["pkg/src/a.ts", "pkg/test/a.test.ts"];
    const f = makeFakes(world);
    expect((await runIssue(queued(), f.deps)).record.state).toBe("MERGED");
  });

  it("refuses when Tirion changes nothing on the first attempt", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult(), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "Tirion made no changes" });
    expect(f.ops.runVerify).not.toHaveBeenCalled();
  });

  it("refuses a PR that was closed without a merge", async () => {
    const world = makeWorld();
    world.prState = "CLOSED";
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "PR #7 is CLOSED" });
    expect(f.ops.mergePr).not.toHaveBeenCalled();
  });
});

describe("Tirion outcomes", () => {
  it("reruns after exit 75 without counting an attempt", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("retryable", { exitCode: 75 }), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 0 });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
    expect(f.ops.resetWorktree).not.toHaveBeenCalled();
  });

  it("resets the worktree and reruns after an unknown session, without counting", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("unknown_session", { exitCode: 3 }), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 0 });
    expect(f.ops.resetWorktree).toHaveBeenCalledWith(path.resolve(ROOT, KEY), BASE);
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
  });

  it("counts a failed run and retries", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("attempt_failed", { finalText: "gave up" }), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 1 });
    expect(f.ops.runTirion.mock.calls[1]![0].task).toContain("gave up");
    expect(f.ops.commit.mock.calls.at(-1)![1].attempt).toBe(2);
  });

  it("sends a permission_fail with a diff on to the behavior gate", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("permission_fail"), diff: true }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 0 });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
  });

  it.each<TirionExitClass>(["attempt_failed", "permission_fail", "ok"])(
    "sends the diff of a %s run to the behavior gate and records Tirion's own verdict",
    async (cls) => {
      const world = makeWorld();
      world.tirionSteps = [{ result: tirionResult(cls, { exitCode: 1 }), diff: true }];
      const f = makeFakes(world);
      const result = await runIssue(queued(), f.deps);
      expect(result.record).toMatchObject({ state: "MERGED", attempt: 0 });
      expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
      expect(f.ops.runVerify).toHaveBeenCalledTimes(1);
      const commit = world.ledger.find((e) => e.kind === "commit");
      expect(commit?.detail).toMatch(new RegExp(`^committed [0-9a-f]{8} tirion_self=${cls}$`));
    },
  );

  it("lets the behavior gate fail a diff Tirion called incomplete, then retries", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("attempt_failed"), diff: true }];
    world.verifyOutcomes = [verifyOutcome(false)];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 1 });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
  });

  it("counts only a run with no diff as a failed attempt, whatever Tirion said", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("attempt_failed"), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record.attempt).toBe(1);
    expect(f.ops.runVerify).toHaveBeenCalledTimes(1);
    expect(world.ledger.filter((e) => e.kind === "commit")).toHaveLength(1);
  });

  it("does not look for a diff after retryable or unknown_session runs that stay failed", async () => {
    for (const cls of ["retryable", "unknown_session"] as const) {
      const world = makeWorld();
      world.tirionSteps = Array.from({ length: 4 }, () => ({ result: tirionResult(cls), diff: true }));
      const f = makeFakes(world);
      const result = await runIssue(queued(), f.deps);
      expect(world.ledger.some((e) => e.kind === "commit" && e.detail.includes(`tirion_self=${cls}`))).toBe(false);
      expect(result.record.attempt).toBeGreaterThanOrEqual(1);
    }
  });

  it("writes usdMicros=unknown, and says what the budget counts, when Tirion left no result file", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("ok", { usdMicros: null }), diff: true }];
    const f = makeFakes(world);
    await runIssue(queued(), f.deps);
    const detail = world.ledger.find((e) => e.kind === "tirion")?.detail ?? "";
    expect(detail).toBe("class=ok exit=0 usdMicros=unknown (the budget counts $0.25 for this run)");
  });

  it("passes Tirion a log that writes its warnings to the ledger", async () => {
    const f = makeFakes(makeWorld());
    await runIssue(queued(), f.deps);
    await f.ops.runTirion.mock.calls[0]![0].log?.("tirion: no result file (cost unknown)");
    expect(f.world.ledger.find((e) => e.kind === "warning")).toMatchObject({
      agent: "fixer",
      detail: "tirion: no result file (cost unknown)",
    });
  });

  it("gives Tirion the target's fixer_test as the only test command", async () => {
    const f = makeFakes(makeWorld());
    const loaded = await f.ops.loadFixContext(queued());
    f.ops.loadFixContext.mockResolvedValue({ ...loaded, target: { pkg: ".", fixerTest: "npm test -- --exclude test/git.test.ts" } });
    await runIssue(queued(), f.deps);
    const task = f.ops.runTirion.mock.calls[0]![0].task;
    expect(task).toContain("exactly:\nnpm test -- --exclude test/git.test.ts\n");
    expect(task).not.toContain("npm --prefix");
  });

  it("opens the PR with Tirion's summary, or with rule, Sonar message and location when it has none", async () => {
    const withSummary = makeFakes(makeWorld());
    await runIssue(queued(), withSummary.deps);
    expect(withSummary.ops.createPr.mock.calls[0]![0].title).toBe("fix(typescript:S2871): sort with a comparator");
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("ok", { structured: undefined, finalText: "" }), diff: true }];
    const without = makeFakes(world);
    await runIssue(queued(), without.deps);
    expect(without.ops.createPr.mock.calls[0]![0].title).toBe(
      "fix(typescript:S2871): Provide a compare function (pkg/src/a.ts:3)",
    );
  });

  it("counts a permission_fail without a diff as an attempt", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("permission_fail"), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 1 });
  });

  it("leaves the record WORKTREE_READY, counts no attempt and charges nothing when Tirion was not found", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("not_started", { exitCode: 1, usdMicros: 0, structured: undefined, finalText: "", notStartedDetail: "spawn tirion ENOENT" }), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "WORKTREE_READY", attempt: 0 });
    expect(result.infrastructure).toBe("Tirion could not be started: spawn tirion ENOENT");
    expect(lastSaved(world)).toMatchObject({ state: "WORKTREE_READY", attempt: 0 });
    expect(f.ops.runTirion).toHaveBeenCalledOnce();
    expect(f.ops.commit).not.toHaveBeenCalled();
    expect(f.ops.runVerify).not.toHaveBeenCalled();
    expect(f.ops.pushBranch).not.toHaveBeenCalled();
    const tirion = world.ledger.filter((event) => event.kind === "tirion");
    expect(tirion).toHaveLength(1);
    expect(tirion[0]?.detail).toContain("usdMicros=0");
    expect(chargedMicros(tirion[0]?.detail ?? "")).toBe(0);
    expect(world.ledger.some((event) => event.kind === "infrastructure")).toBe(true);
    const resumed = await runIssue(lastSaved(world), f.deps);
    expect(resumed.record.state).toBe("MERGED");
    expect(resumed.infrastructure).toBeUndefined();
  });

  it("logs class=not_started with usdMicros=0 and the first line of the error as the reason, and the budget charges nothing", async () => {
    const world = makeWorld();
    const refusal = "Sandbox path escapes root: /work/crew-worktrees/express/k";
    world.tirionSteps = [{ result: tirionResult("not_started", { exitCode: 1, usdMicros: 0, structured: undefined, finalText: "", notStartedDetail: refusal }), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    const detail = world.ledger.find((event) => event.kind === "tirion")?.detail ?? "";
    expect(detail).toBe(`class=not_started exit=1 usdMicros=0 reason=${refusal}`);
    expect(chargedMicros(detail)).toBe(0);
    expect(result).toMatchObject({ infrastructure: `Tirion could not be started: ${refusal}`, record: { state: "WORKTREE_READY", attempt: 0 } });
  });

  it("puts the tail of a failed Tirion run in the ledger and in the feedback of the next attempt", async () => {
    const world = makeWorld();
    const tail = "npm ERR! missing script | Error: model gave up";
    world.tirionSteps = [
      { result: tirionResult("attempt_failed", { exitCode: 1, finalText: "", outputTail: tail }), diff: false },
      { result: tirionResult("ok"), diff: true },
    ];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 1 });
    const details = world.ledger.filter((event) => event.kind === "tirion").map((event) => event.detail);
    expect(details[0]).toBe(`class=attempt_failed exit=1 usdMicros=90000 tail=${tail}`);
    expect(details[1]).not.toContain("tail=");
    expect(chargedMicros(details[0] ?? "")).toBe(90_000);
    const artifacts = JSON.parse(readFileSync(artifactsFile(stateDir, KEY), "utf8")) as { feedback?: string };
    expect(artifacts.feedback).toContain(`Tirion's last output: ${tail}`);
  });

  it("still counts an ordinary non-zero Tirion exit as a failed attempt", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("attempt_failed", { exitCode: 1, finalText: "tests would not pass" }), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.infrastructure).toBeUndefined();
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 1 });
  });

  it("stops the run, keeping the state, when Tirion is interrupted", async () => {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult("interrupted", { exitCode: 143 }), diff: false }];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.status).toBe("failed");
    expect(result.record.state).toBe("TIRION_RUNNING");
    expect(result.record.attempt).toBe(0);
    const resumed = await runIssue(lastSaved(world), f.deps);
    expect(resumed.record.state).toBe("MERGED");
  });
});

describe("a Sonar issue that is no longer open", () => {
  it("retires the record before prepare does any work", async () => {
    const world = makeWorld();
    world.sonarOpen = false;
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "resolved upstream: no longer open in SonarQube" });
    expect(f.ops.ensureWorktree).not.toHaveBeenCalled();
    expect(f.ops.runTirion).not.toHaveBeenCalled();
    expect(f.ops.closePr).not.toHaveBeenCalled(); // never pushed: no PR to close
    expect(world.ledger.filter((e) => e.kind === "superseded")).toEqual([
      expect.objectContaining({ key: KEY, detail: "resolved upstream: no longer open in SonarQube" }),
    ]);
    expect(transitions(world)).toEqual(["QUEUED>REFUSED"]);
  });

  it("retires a record whose PR is open, and closes the PR with the reason, keeping the branch", async () => {
    const world = makeWorld();
    const f = makeFakes(world);
    f.ops.isSonarIssueOpen.mockResolvedValueOnce(true).mockResolvedValue(false); // closed while the gate ran
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", prNumber: 7 });
    expect(f.ops.mergePr).not.toHaveBeenCalled();
    expect(world.closedPrs).toEqual([
      { branch: `proofshift/${KEY}`, comment: "resolved upstream: no longer open in SonarQube — ProofShift" },
    ]);
    expect(world.pr?.state).toBe("CLOSED");
    expect(f.ops.resetWorktree).not.toHaveBeenCalled(); // nothing deletes the branch or its worktree
  });
});

describe("merging only what was verified on the current main", () => {
  const NEW_MAIN = sha(9);

  it("merges at once when main has not moved", async () => {
    const f = makeFakes(makeWorld());
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("MERGED");
    expect(f.ops.baseStatus).toHaveBeenCalledTimes(1);
    expect(f.ops.rebaseOnto).not.toHaveBeenCalled();
    expect(f.ops.runVerify).toHaveBeenCalledTimes(1);
  });

  it("rebases onto the moved main, verifies and gates again on the new head, then merges that head", async () => {
    const world = makeWorld();
    world.mainTip = NEW_MAIN;
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 0, baseSha: NEW_MAIN, headSha: sha(51) });
    expect(f.ops.rebaseOnto).toHaveBeenCalledWith(path.resolve(ROOT, KEY), NEW_MAIN);
    expect(f.ops.runVerify).toHaveBeenCalledTimes(2);
    expect(f.ops.runVerify.mock.calls[1]![2]).toMatchObject({ baseSha: NEW_MAIN });
    expect(f.ops.pushBranch).toHaveBeenCalledTimes(2);
    expect(f.ops.mergePr).toHaveBeenCalledTimes(1);
    expect(f.ops.mergePr).toHaveBeenCalledWith(7, sha(51));
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(transitions(world).slice(5)).toEqual([
      "SONAR_PENDING>GATE_PASSED",
      "GATE_PASSED>LOCAL_VERIFIED", // main moved: back through the existing edge
      "LOCAL_VERIFIED>PR_OPEN",
      "PR_OPEN>SONAR_PENDING",
      "SONAR_PENDING>GATE_PASSED",
      "GATE_PASSED>MERGED",
    ]);
  });

  it("does not merge the old head: the gate has to pass on the rebased one", async () => {
    const world = makeWorld();
    world.mainTip = NEW_MAIN;
    world.gateFor = (head) => (head === sha(51) ? "NONE" : "OK");
    const f = makeFakes(world, { sonarTimeoutMs: 60_000 });
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "SonarQube gate timed out" });
    expect(f.ops.mergePr).not.toHaveBeenCalled();
  });

  it("retires the record and closes its PR when the rebase conflicts", async () => {
    const world = makeWorld();
    world.mainTip = NEW_MAIN;
    world.rebaseConflict = true;
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    const reason = `superseded: conflicts with main after ${NEW_MAIN.slice(0, 8)}`;
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: reason, attempt: 0 });
    expect(f.ops.mergePr).not.toHaveBeenCalled();
    expect(f.ops.pushBranch).toHaveBeenCalledTimes(1);
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(world.closedPrs).toEqual([{ branch: `proofshift/${KEY}`, comment: `${reason} — ProofShift` }]);
    expect(world.ledger.filter((e) => e.kind === "superseded").map((e) => e.detail)).toEqual([reason]);
  });

  it("retires the record when verify_cpu fails on the rebased branch, without calling Tirion again", async () => {
    const world = makeWorld();
    world.mainTip = NEW_MAIN;
    world.verifyOutcomes = [verifyOutcome(true), verifyOutcome(false)];
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record.state).toBe("REFUSED");
    expect(result.record.refusedReason).toContain("behavior gate failed after rebasing onto");
    expect(result.record.attempt).toBe(0);
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(f.ops.mergePr).not.toHaveBeenCalled();
    expect(world.closedPrs).toHaveLength(1);
  });

  it("runs verify_cpu again after a crash between the rebase and the verify", async () => {
    const world = makeWorld();
    world.mainTip = NEW_MAIN;
    const f = makeFakes(world);
    f.ops.runVerify.mockResolvedValueOnce(verifyOutcome(true)).mockRejectedValueOnce(new Error("power cut"));
    const crashed = await runIssue(queued(), f.deps);
    expect(crashed.status).toBe("failed");
    expect(crashed.record.state).toBe("LOCAL_VERIFIED");
    expect(f.ops.mergePr).not.toHaveBeenCalled();

    const resumed = await runIssue(lastSaved(world), f.deps);
    expect(resumed.record.state).toBe("MERGED");
    expect(f.ops.runVerify).toHaveBeenCalledTimes(3);
    expect(f.ops.rebaseOnto).toHaveBeenCalledTimes(1);
    expect(f.ops.mergePr).toHaveBeenCalledWith(7, sha(51));
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
  });

  it("re-verifies a head that is not the one the gate passed, even when main has not moved", async () => {
    const world = makeWorld();
    const f = makeFakes(world);
    f.ops.mergePr.mockImplementationOnce(async () => {
      throw new Error("network");
    });
    await runIssue(queued(), f.deps);
    world.head = sha(77); // a rebase that a crash cut short left a new head in the worktree
    const resumed = await runIssue(lastSaved(world), f.deps);
    expect(resumed.record.state).toBe("MERGED");
    expect(f.ops.runVerify).toHaveBeenCalledTimes(2);
    expect(f.ops.rebaseOnto).toHaveBeenCalledTimes(1);
    expect(f.ops.mergePr).toHaveBeenLastCalledWith(7, sha(51));
  });
});

// The Timber sequence: queued at 6a1305e, main moved before prepare started, and again while the gate ran.
describe("starting from the current main", () => {
  const QUEUED_AT = "6a1305e".padEnd(40, "0");
  const TIP = "1db24b0".padEnd(40, "0");
  const tipNote = `base moved to ${TIP.slice(0, 8)} before work started`;

  it("builds the worktree from the new tip, saves it as the baseSha and logs it", async () => {
    const world = makeWorld();
    world.queuedTip = TIP;
    const f = makeFakes(world);
    const result = await runIssue(queued({ baseSha: QUEUED_AT }), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", key: KEY, baseSha: TIP, branch: `proofshift/${KEY}` });
    expect(f.ops.ensureWorktree).toHaveBeenCalledWith(KEY, TIP);
    expect(f.ops.changedFiles).toHaveBeenCalledWith(path.resolve(ROOT, KEY), TIP);
    expect(f.ops.runVerify.mock.calls[0]![2]).toMatchObject({ baseSha: TIP });
    expect(world.saved[0]).toMatchObject({ state: "QUEUED", baseSha: TIP }); // saved before the worktree exists
    expect(world.ledger.filter((e) => e.kind === "base").map((e) => e.detail)).toEqual([tipNote]);
    expect(f.ops.rebaseOnto).not.toHaveBeenCalled();
  });

  it("changes nothing when main is still at the recorded base", async () => {
    const world = makeWorld();
    const f = makeFakes(world);
    await runIssue(queued(), f.deps);
    expect(f.ops.ensureWorktree).toHaveBeenCalledWith(KEY, BASE);
    expect(f.ops.fileExistsAt).not.toHaveBeenCalled();
    expect(world.ledger.some((e) => e.kind === "base")).toBe(false);
  });

  it("retires the record when the file is gone at the tip, before any worktree", async () => {
    const world = makeWorld();
    world.queuedTip = TIP;
    world.fileAtTip = false;
    const f = makeFakes(world);
    const result = await runIssue(queued({ baseSha: QUEUED_AT }), f.deps);
    expect(result.record).toMatchObject({
      state: "REFUSED",
      refusedReason: `superseded: the file no longer exists on main at ${TIP.slice(0, 8)}`,
    });
    expect(f.ops.fileExistsAt).toHaveBeenCalledWith(TIP, "pkg/src/a.ts");
    expect(f.ops.ensureWorktree).not.toHaveBeenCalled();
    expect(f.ops.runTirion).not.toHaveBeenCalled();
  });

  it("checks that the issue is still open before it moves the base", async () => {
    const world = makeWorld();
    world.queuedTip = TIP;
    world.sonarOpen = false;
    const f = makeFakes(world);
    const result = await runIssue(queued({ baseSha: QUEUED_AT }), f.deps);
    expect(result.record.refusedReason).toBe("resolved upstream: no longer open in SonarQube");
    expect(f.ops.fetchBaseTip).not.toHaveBeenCalled();
    expect(f.ops.ensureWorktree).not.toHaveBeenCalled();
  });

  it("keeps the key: reconcile still finds the branch and its commit after the base moved", async () => {
    const world = makeWorld();
    world.queuedTip = TIP;
    const f = makeFakes(world);
    await runIssue(queued({ baseSha: QUEUED_AT }), f.deps);
    const running = world.saved.find((record) => record.state === "TIRION_RUNNING");
    expect(running).toMatchObject({ key: KEY, baseSha: TIP, branch: `proofshift/${KEY}` });
    const findCommitWithTrailer = vi.fn(async (_wt: string, branch: string, key: string, baseSha?: string) =>
      branch === `proofshift/${KEY}` && key === KEY && baseSha === TIP ? sha(1) : undefined,
    );
    const deps = { ...f.deps.reconcile, git: { ...f.deps.reconcile.git, findCommitWithTrailer } };
    expect(await reconcile(running!, deps)).toMatchObject({ action: "skipToVerify", commitSha: sha(1) });
  });
});

describe("Tirion made no changes (P12g)", () => {
  const TIP = sha(7);
  const STALE = sha(6);

  function noChangeWorld(): World {
    const world = makeWorld();
    world.tirionSteps = [{ result: tirionResult(), diff: false }];
    world.queuedTip = TIP;
    return world;
  }

  it("retires the record as resolved upstream when the issue closes once the analysis catches up", async () => {
    const world = noChangeWorld();
    world.analysisRevisions = [STALE, STALE, TIP];
    const f = makeFakes(world);
    f.ops.isSonarIssueOpen.mockResolvedValueOnce(true).mockResolvedValue(false); // open for prepare, fixed by the time of the check
    const result = await runIssue(queued({ baseSha: TIP }), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: RESOLVED_UPSTREAM });
    expect(f.ops.getLatestAnalysisRevision).toHaveBeenCalledTimes(3);
    expect(world.sleeps).toEqual([30_000, 30_000]);
    expect(f.ops.isSonarIssueOpen).toHaveBeenCalledTimes(2);
    expect(world.ledger.some((e) => e.kind === "superseded" && e.detail === RESOLVED_UPSTREAM)).toBe(true);
  });

  it("refuses when the issue is still open after the analysis caught up", async () => {
    const world = noChangeWorld();
    world.analysisRevisions = [STALE, TIP];
    const f = makeFakes(world);
    const result = await runIssue(queued({ baseSha: TIP }), f.deps);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "Tirion made no changes" });
    expect(world.sleeps).toEqual([30_000]);
    expect(f.ops.isSonarIssueOpen).toHaveBeenCalledTimes(2);
  });

  it("refuses with a note when SonarQube never analyses the tip", async () => {
    const world = noChangeWorld();
    world.analysisRevisions = [STALE];
    const f = makeFakes(world, { sonarPollMs: 30_000, sonarTimeoutMs: 90_000 });
    const result = await runIssue(queued({ baseSha: TIP }), f.deps);
    expect(result.record).toMatchObject({
      state: "REFUSED",
      refusedReason: `Tirion made no changes (SonarQube had not analysed ${TIP} yet)`,
    });
    expect(world.sleeps).toEqual([30_000, 30_000, 30_000]);
    expect(f.ops.isSonarIssueOpen).toHaveBeenCalledTimes(1); // prepare only: no answer to trust after the timeout
  });
});

describe("a gate failure on a stale base", () => {
  const NEW_MAIN = sha(9);
  const rebasedNote = `gate failed on a stale base: rebased onto ${NEW_MAIN.slice(0, 8)}, checking the gate again`;

  it("rebases, verifies and gates again without calling Tirion, and counts no attempt", async () => {
    const world = makeWorld();
    world.mainTip = NEW_MAIN;
    world.gateFor = (head) => (head === sha(1) ? "ERROR" : "OK"); // PR #3's line-88 problem, not ours
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 0, baseSha: NEW_MAIN, headSha: sha(51) });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(f.ops.rebaseOnto).toHaveBeenCalledTimes(1);
    expect(f.ops.rebaseOnto).toHaveBeenCalledWith(path.resolve(ROOT, KEY), NEW_MAIN);
    expect(f.ops.runVerify).toHaveBeenCalledTimes(2);
    expect(f.ops.runVerify.mock.calls[1]![2]).toMatchObject({ baseSha: NEW_MAIN });
    expect(f.ops.pushBranch).toHaveBeenCalledTimes(2);
    expect(f.ops.mergePr).toHaveBeenCalledWith(7, sha(51));
    expect(transitions(world)).not.toContain("SONAR_PENDING>GATE_FAILED");
    expect(transitions(world)).toContain("SONAR_PENDING>LOCAL_VERIFIED");
    expect(world.ledger.filter((e) => e.to === "LOCAL_VERIFIED" && e.from === "SONAR_PENDING").map((e) => e.detail)).toEqual([
      rebasedNote,
    ]);
  });

  it("still calls Tirion when main has not moved", async () => {
    const world = makeWorld();
    world.gateFor = (head) => (head === sha(1) ? "ERROR" : "OK");
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    expect(result.record).toMatchObject({ state: "MERGED", attempt: 1 });
    expect(f.ops.baseStatus).toHaveBeenCalled();
    expect(f.ops.rebaseOnto).not.toHaveBeenCalled();
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
    expect(transitions(world)).toContain("SONAR_PENDING>GATE_FAILED");
  });

  it("retires the record, without a Tirion round, when the rebase conflicts", async () => {
    const world = makeWorld();
    world.mainTip = NEW_MAIN;
    world.rebaseConflict = true;
    world.gateFor = () => "ERROR";
    const f = makeFakes(world);
    const result = await runIssue(queued(), f.deps);
    const reason = `superseded: conflicts with main after ${NEW_MAIN.slice(0, 8)}`;
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: reason, attempt: 0 });
    expect(f.ops.runTirion).toHaveBeenCalledTimes(1);
    expect(world.closedPrs).toEqual([{ branch: `proofshift/${KEY}`, comment: `${reason} — ProofShift` }]);
  });

  it("rebases at most twice per record, then falls back to a Tirion round", async () => {
    const world = makeWorld();
    world.gateFor = () => "ERROR";
    const f = makeFakes(world);
    let fetches = 0;
    f.ops.baseStatus.mockImplementation(async () => ({ tip: sha(100 + ++fetches), mergeBase: world.mergeBase })); // main moves every time
    const result = await runIssue(queued(), f.deps);
    expect(f.ops.rebaseOnto).toHaveBeenCalledTimes(2);
    expect(f.ops.baseStatus).toHaveBeenCalledTimes(2); // no fetch once the bound is reached
    expect(f.ops.runTirion).toHaveBeenCalledTimes(2);
    expect(result.record).toMatchObject({ state: "REFUSED", refusedReason: "retries exhausted", attempt: 2 });
    expect(transitions(world).filter((t) => t === "SONAR_PENDING>GATE_FAILED")).toHaveLength(2);
  });
});

describe("writeJsonAtomic and loadOmegaCheckpoint", () => {
  it("writes a file with no temp file left and reads a live checkpoint back", async () => {
    const file = path.join(stateDir, "nested", "cp.json");
    await writeJsonAtomic(file, { nextNodeIds: ["verify"], n: 1 });
    expect(existsSync(`${file}.tmp`)).toBe(false);
    expect(await loadOmegaCheckpoint(file)).toMatchObject({ nextNodeIds: ["verify"] });
  });

  it("ignores a missing, torn or finished checkpoint", async () => {
    const file = path.join(stateDir, "cp.json");
    expect(await loadOmegaCheckpoint(file)).toBeUndefined();
    await writeJsonAtomic(file, { nextNodeIds: [] });
    expect(await loadOmegaCheckpoint(file)).toBeUndefined();
    await writeJsonAtomic(file, { other: true });
    expect(await loadOmegaCheckpoint(file)).toBeUndefined();
  });

  it("keeps a failed checkpoint: its failed step runs again", async () => {
    const file = path.join(stateDir, "cp.json");
    await writeJsonAtomic(file, { phase: "failed", nextNodeIds: [] });
    expect(await loadOmegaCheckpoint(file)).toMatchObject({ phase: "failed" });
  });
});
