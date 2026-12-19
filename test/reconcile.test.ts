import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as gitModule from "../src/git.js";
import type { PrInfo } from "../src/git.js";
import { reconcile, reconcileAll, type ReconcileDeps } from "../src/reconcile.js";
import type { PullRequestAnalysis } from "../src/sonar.js";
import type { IssueRecord, IssueState } from "../src/state.js";
import { CheckpointStore } from "../src/store.js";
import * as tirionModule from "../src/tirion.js";

vi.mock("../src/tirion.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/tirion.js")>()),
  runTirion: vi.fn(),
}));
vi.mock("../src/git.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/git.js")>()),
  createPr: vi.fn(),
}));

const KEY = "abc1234567";
const BASE = "b".repeat(40);
const HEAD = "h".repeat(40);
const ROOT = "/wt";
const WORKTREE = path.resolve(ROOT, KEY);

function record(state: IssueState, extra: Partial<IssueRecord> = {}): IssueRecord {
  return {
    key: KEY,
    target: "timber",
    sonarIssueKey: "AX1",
    rule: "typescript:S2871",
    severity: "MAJOR",
    filePath: "src/a.ts",
    line: 3,
    baseSha: BASE,
    state,
    attempt: 0,
    tirionSessionId: `ps-${KEY}`,
    branch: `proofshift/${KEY}`,
    history: [],
    ...extra,
  };
}

function pr(state: string, headRefOid = HEAD): PrInfo {
  return { number: 7, headRefOid, state, url: "https://example.test/pr/7" };
}

function analysis(commitSha: string, gateStatus: "OK" | "ERROR" | "NONE" = "OK"): PullRequestAnalysis {
  return { gateStatus, commitSha, analysisDate: undefined };
}

interface Fakes {
  deps: ReconcileDeps;
  warn: ReturnType<typeof vi.fn>;
}

/** Defaults: worktree exists at baseSha, clean, no trailer commit, no remote branch, no PR. */
function fakes(overrides: Partial<{
  exists: boolean;
  head: string;
  dirty: boolean;
  trailer: string | undefined;
  remote: string | undefined;
  pr: PrInfo | undefined;
  analysis: PullRequestAnalysis | undefined;
}> = {}): Fakes {
  const o = { exists: true, head: BASE, dirty: false, trailer: undefined, remote: undefined, pr: undefined, analysis: undefined, ...overrides };
  const warn = vi.fn();
  const deps: ReconcileDeps = {
    worktreeRoot: ROOT,
    fs: { exists: vi.fn(async () => o.exists) },
    git: {
      headSha: vi.fn(async () => o.head),
      isDirty: vi.fn(async () => o.dirty),
      findCommitWithTrailer: vi.fn(async () => o.trailer),
      findRemoteBranch: vi.fn(async () => o.remote),
    },
    gh: { findPrByHead: vi.fn(async () => o.pr) },
    sonar: { getPullRequestAnalysis: vi.fn(async () => o.analysis) },
    warn,
  };
  return { deps, warn };
}

beforeEach(() => {
  vi.mocked(tirionModule.runTirion).mockClear();
  vi.mocked(gitModule.createPr).mockClear();
});

describe("reconcile table", () => {
  it("QUEUED starts", async () => {
    const { deps } = fakes();
    expect(await reconcile(record("QUEUED"), deps)).toMatchObject({ key: KEY, action: "start" });
  });

  it("WORKTREE_READY starts when the worktree is at baseSha", async () => {
    const { deps } = fakes();
    const decision = await reconcile(record("WORKTREE_READY"), deps);
    expect(decision.action).toBe("start");
    expect(deps.fs.exists).toHaveBeenCalledWith(WORKTREE);
  });

  it("WORKTREE_READY recreates a missing worktree", async () => {
    const { deps } = fakes({ exists: false });
    expect((await reconcile(record("WORKTREE_READY"), deps)).action).toBe("recreateWorktree");
    expect(deps.git.headSha).not.toHaveBeenCalled();
  });

  it("WORKTREE_READY recreates a worktree whose HEAD is not baseSha", async () => {
    const { deps } = fakes({ head: "c".repeat(40) });
    expect((await reconcile(record("WORKTREE_READY"), deps)).action).toBe("recreateWorktree");
  });

  it("TIRION_RUNNING with a trailer commit skips to verify and never calls Tirion", async () => {
    const { deps } = fakes({ trailer: "t".repeat(40), dirty: true });
    const decision = await reconcile(record("TIRION_RUNNING", { attempt: 1 }), deps);
    expect(decision).toMatchObject({ action: "skipToVerify", commitSha: "t".repeat(40) });
    expect(deps.git.findCommitWithTrailer).toHaveBeenCalledWith(WORKTREE, `proofshift/${KEY}`, KEY, BASE);
    expect(tirionModule.runTirion).not.toHaveBeenCalled();
  });

  it("TIRION_RUNNING with uncommitted changes resumes the same session", async () => {
    const { deps } = fakes({ dirty: true });
    expect(await reconcile(record("TIRION_RUNNING"), deps)).toMatchObject({
      action: "resumeTirion",
      sessionId: `ps-${KEY}`,
      dirty: true,
    });
  });

  it("TIRION_RUNNING with a clean worktree resumes the same session too", async () => {
    const { deps } = fakes({ dirty: false });
    expect(await reconcile(record("TIRION_RUNNING"), deps)).toMatchObject({
      action: "resumeTirion",
      sessionId: `ps-${KEY}`,
      dirty: false,
    });
  });

  it("TIRION_RUNNING with a vanished worktree and no trailer recreates it", async () => {
    const { deps } = fakes({ exists: false });
    expect((await reconcile(record("TIRION_RUNNING"), deps)).action).toBe("recreateWorktree");
  });

  it("LOCAL_VERIFIED adopts an existing PR", async () => {
    const { deps } = fakes({ pr: pr("OPEN"), remote: "r" });
    expect(await reconcile(record("LOCAL_VERIFIED"), deps)).toMatchObject({ action: "adoptPr", prNumber: 7 });
  });

  it("LOCAL_VERIFIED opens a PR when none exists, noting the remote branch", async () => {
    const withBranch = fakes({ remote: "r" });
    expect(await reconcile(record("LOCAL_VERIFIED"), withBranch.deps)).toMatchObject({
      action: "openPr",
      remoteBranchExists: true,
    });
    const without = fakes();
    expect(await reconcile(record("LOCAL_VERIFIED"), without.deps)).toMatchObject({
      action: "openPr",
      remoteBranchExists: false,
    });
  });

  it.each<IssueState>(["LOCAL_VERIFY_FAILED", "GATE_FAILED"])("%s retries or refuses", async (state) => {
    const { deps } = fakes();
    expect((await reconcile(record(state), deps)).action).toBe("retryOrRefuse");
  });

  it.each<IssueState>(["PR_OPEN", "SONAR_PENDING"])("%s keeps polling an open PR", async (state) => {
    const { deps } = fakes({ pr: pr("OPEN") });
    expect(await reconcile(record(state, { prNumber: 7 }), deps)).toMatchObject({
      action: "pollGate",
      prNumber: 7,
    });
  });

  it.each<IssueState>(["PR_OPEN", "SONAR_PENDING"])("%s marks a merged PR merged", async (state) => {
    const { deps } = fakes({ pr: pr("MERGED") });
    expect((await reconcile(record(state, { prNumber: 7 }), deps)).action).toBe("markMerged");
  });

  it.each<IssueState>(["PR_OPEN", "SONAR_PENDING"])("%s refuses a closed PR", async (state) => {
    const { deps } = fakes({ pr: pr("CLOSED") });
    expect(await reconcile(record(state, { prNumber: 7 }), deps)).toMatchObject({
      action: "refuse",
      reason: "PR closed by someone",
    });
  });

  it("PR_OPEN refuses when the PR cannot be found instead of opening another", async () => {
    const { deps } = fakes();
    expect((await reconcile(record("PR_OPEN", { prNumber: 7 }), deps)).action).toBe("refuse");
  });

  it("GATE_PASSED merges when the gate belongs to the current head", async () => {
    const { deps } = fakes({ pr: pr("OPEN"), analysis: analysis(HEAD) });
    expect(await reconcile(record("GATE_PASSED", { prNumber: 7, headSha: HEAD }), deps)).toMatchObject({
      action: "merge",
      prNumber: 7,
      headSha: HEAD,
    });
    expect(deps.sonar.getPullRequestAnalysis).toHaveBeenCalledWith(7);
  });

  it("GATE_PASSED marks an already merged PR merged without asking Sonar", async () => {
    const { deps } = fakes({ pr: pr("MERGED") });
    expect((await reconcile(record("GATE_PASSED", { prNumber: 7 }), deps)).action).toBe("markMerged");
    expect(deps.sonar.getPullRequestAnalysis).not.toHaveBeenCalled();
  });

  it("GATE_PASSED polls again when Sonar analysed an older head", async () => {
    const { deps } = fakes({ pr: pr("OPEN"), analysis: analysis("o".repeat(40)) });
    expect((await reconcile(record("GATE_PASSED", { prNumber: 7, headSha: HEAD }), deps)).action).toBe("pollGate");
  });

  it("GATE_PASSED polls again when the PR head moved since the checkpoint", async () => {
    const moved = "m".repeat(40);
    const { deps } = fakes({ pr: pr("OPEN", moved), analysis: analysis(moved) });
    expect((await reconcile(record("GATE_PASSED", { prNumber: 7, headSha: HEAD }), deps)).action).toBe("pollGate");
  });

  it("GATE_PASSED polls again when there is no analysis or the gate is not OK", async () => {
    const none = fakes({ pr: pr("OPEN") });
    expect((await reconcile(record("GATE_PASSED", { headSha: HEAD }), none.deps)).action).toBe("pollGate");
    const failed = fakes({ pr: pr("OPEN"), analysis: analysis(HEAD, "ERROR") });
    expect((await reconcile(record("GATE_PASSED", { headSha: HEAD }), failed.deps)).action).toBe("pollGate");
  });

  it("GATE_PASSED refuses a PR closed by someone", async () => {
    const { deps } = fakes({ pr: pr("CLOSED") });
    expect(await reconcile(record("GATE_PASSED", { prNumber: 7 }), deps)).toMatchObject({
      action: "refuse",
      reason: "PR closed by someone",
    });
  });

  it("MERGED is skipped once the PR is really merged", async () => {
    const { deps, warn } = fakes({ pr: pr("MERGED") });
    expect(await reconcile(record("MERGED", { prNumber: 7 }), deps)).toMatchObject({
      action: "skip",
      note: "already done, verified on remote",
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("MERGED whose PR is not merged polls the gate and warns", async () => {
    const { deps, warn } = fakes({ pr: pr("OPEN") });
    expect(await reconcile(record("MERGED", { prNumber: 7 }), deps)).toMatchObject({
      action: "pollGate",
      prNumber: 7,
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("MERGED with no PR at all polls the gate and warns", async () => {
    const { deps, warn } = fakes();
    expect((await reconcile(record("MERGED"), deps)).action).toBe("pollGate");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("REFUSED is skipped without touching the remote", async () => {
    const { deps } = fakes();
    expect(await reconcile(record("REFUSED"), deps)).toMatchObject({
      action: "skip",
      note: "already done, verified on remote",
    });
    expect(deps.gh.findPrByHead).not.toHaveBeenCalled();
  });

  it("every decision carries a non-empty note", async () => {
    const states: IssueState[] = [
      "QUEUED", "WORKTREE_READY", "TIRION_RUNNING", "LOCAL_VERIFIED", "LOCAL_VERIFY_FAILED",
      "PR_OPEN", "SONAR_PENDING", "GATE_PASSED", "GATE_FAILED", "MERGED", "REFUSED",
    ];
    for (const state of states) {
      const { deps } = fakes({ pr: pr("OPEN") });
      expect((await reconcile(record(state), deps)).note.length).toBeGreaterThan(0);
    }
  });

  it("never leads to a second createPr for a PR_OPEN record whose PR exists", async () => {
    for (const found of [pr("OPEN"), pr("MERGED"), pr("CLOSED")]) {
      const { deps } = fakes({ pr: found });
      const decision = await reconcile(record("PR_OPEN", { prNumber: 7 }), deps);
      expect(decision.action).not.toBe("openPr");
    }
    expect(gitModule.createPr).not.toHaveBeenCalled();
  });
});

describe("reconcileAll", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "ps-reconcile-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  async function seed(): Promise<CheckpointStore> {
    const store = new CheckpointStore(tmp);
    await store.save(record("REFUSED", { key: "dddddddddd" }));
    await store.save(record("PR_OPEN", { key: "bbbbbbbbbb", prNumber: 7 }));
    await store.save(record("MERGED", { key: "aaaaaaaaaa", prNumber: 7 }));
    await store.save(record("QUEUED", { key: "cccccccccc" }));
    return store;
  }

  it("lists unfinished issues first, then terminal ones, each sorted by key", async () => {
    const store = await seed();
    const { deps } = fakes({ pr: pr("MERGED") });
    const decisions = await reconcileAll(store, deps);
    expect(decisions.map((d) => [d.key, d.action])).toEqual([
      ["bbbbbbbbbb", "markMerged"],
      ["cccccccccc", "start"],
      ["aaaaaaaaaa", "skip"],
      ["dddddddddd", "skip"],
    ]);
  });

  it("gives the same decisions when run twice on the same state", async () => {
    const store = await seed();
    const { deps } = fakes({ pr: pr("OPEN") });
    const first = await reconcileAll(store, deps);
    const second = await reconcileAll(store, deps);
    expect(second).toEqual(first);
  });

  it("returns nothing for an empty store", async () => {
    const { deps } = fakes();
    expect(await reconcileAll(new CheckpointStore(path.join(tmp, "none")), deps)).toEqual([]);
  });
});
