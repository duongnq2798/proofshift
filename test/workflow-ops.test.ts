import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig } from "../src/config.js";
import type { Runner } from "../src/git.js";
import type { SonarClient } from "../src/sonar.js";
import { createReconcileDeps, createWorkflowOps, headSha, isDirty } from "../src/workflow-ops.js";

const TARGET = parseConfig({
  targets: [{ name: "timber", repo: "owner/timber", sonar_project: "owner_timber", verify_cpu: ["npm test"] }],
}).targets[0]!;

let tmp: string;
let repo: string;
let base: string;

function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "ps-ops-"));
  repo = path.join(tmp, "repo");
  mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "user.email", "t@example.test");
  sh(repo, "config", "user.name", "t");
  writeFileSync(path.join(repo, "a.txt"), "a\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-q", "-m", "base");
  base = sh(repo, "rev-parse", "HEAD");
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function sonar() {
  return {
    getPullRequestGate: vi.fn(async () => ({ status: "OK" as const, conditions: [] })),
    getPullRequestAnalysis: vi.fn(async () => ({ gateStatus: "OK" as const, commitSha: "abc", analysisDate: undefined })),
    searchIssues: vi.fn(async () => []),
    getLatestAnalysisRevision: vi.fn<SonarClient["getLatestAnalysisRevision"]>(async () => "tip1234"),
    getMeasures: vi.fn(async (_component: string, _metrics: readonly string[], scope: { pullRequest?: number } = {}) => ({
      cognitive_complexity: scope.pullRequest === undefined ? "30" : "24",
    })),
  } satisfies Pick<
    SonarClient,
    "getPullRequestGate" | "getPullRequestAnalysis" | "searchIssues" | "getMeasures" | "getLatestAnalysisRevision"
  >;
}

function options(extra: { run?: Runner } = {}) {
  return {
    target: TARGET,
    repoDir: repo,
    worktreeRoot: path.join(tmp, "wt"),
    sonar: sonar(),
    loadFixContext: vi.fn(),
    ...extra,
  };
}

describe("git helpers", () => {
  it("reads the head sha and whether the tree is dirty", async () => {
    expect(await headSha(repo)).toBe(base);
    expect(await isDirty(repo)).toBe(false);
    writeFileSync(path.join(repo, "a.txt"), "changed\n");
    expect(await isDirty(repo)).toBe(true);
  });
});

describe("createReconcileDeps", () => {
  it("checks the filesystem and git for real, and binds Sonar to the target's project", async () => {
    const opts = options();
    const deps = createReconcileDeps(opts);
    expect(deps.worktreeRoot).toBe(opts.worktreeRoot);
    expect(await deps.fs.exists(repo)).toBe(true);
    expect(await deps.fs.exists(path.join(tmp, "nope"))).toBe(false);
    expect(await deps.git.headSha(repo)).toBe(base);
    await deps.sonar.getPullRequestAnalysis(7);
    expect(opts.sonar.getPullRequestAnalysis).toHaveBeenCalledWith("owner_timber", 7);
  });

  it("looks for PRs in the target's repo", async () => {
    const calls: (readonly string[])[] = [];
    const run: Runner = async (_file, args) => {
      calls.push(args);
      return { stdout: "[]", stderr: "" };
    };
    const deps = createReconcileDeps(options({ run }));
    expect(await deps.gh.findPrByHead("proofshift/k")).toBeUndefined();
    expect(calls[0]).toEqual(expect.arrayContaining(["--repo", "owner/timber", "--head", "proofshift/k"]));
  });
});

describe("createWorkflowOps", () => {
  it("makes worktrees under the root and finds the head", async () => {
    const ops = createWorkflowOps(options());
    const worktree = await ops.ensureWorktree("k1", base);
    expect(worktree).toBe(path.resolve(tmp, "wt", "k1"));
    expect(await ops.headSha(worktree)).toBe(base);
    writeFileSync(path.join(worktree, "a.txt"), "fixed\n");
    expect(await ops.changedFiles(worktree, base)).toEqual(["a.txt"]);
    const sha = await ops.commit(worktree, { key: "k1", attempt: 2, issueKey: "AX1", rule: "r", summary: "fix it" });
    expect(sha).toBeDefined();
    expect(await ops.findAttemptCommit(worktree, "proofshift/k1", "k1", base, 2)).toBe(sha);
    expect(await ops.findAttemptCommit(worktree, "proofshift/k1", "k1", base, 1)).toBeUndefined();
    await ops.resetWorktree(worktree, base);
    expect(await ops.headSha(worktree)).toBe(base);
  });

  it("opens and merges PRs in the target's repo", async () => {
    const calls: (readonly string[])[] = [];
    let created = false;
    const run: Runner = async (_file, args) => {
      calls.push(args);
      if (args.includes("create")) created = true;
      if (args.includes("list")) {
        const pr = { number: 7, headRefOid: "deadbeef", state: "OPEN", url: "u" };
        return { stdout: JSON.stringify(created ? [pr] : []), stderr: "" };
      }
      return { stdout: '{"state":"OPEN"}', stderr: "" };
    };
    const ops = createWorkflowOps(options({ run }));
    const pr = await ops.createPr({ branch: "proofshift/k1", base: "main", title: "t", body: "b" });
    expect(pr.number).toBe(7);
    expect(await ops.mergePr(7, "deadbeef")).toBe("merged");
    expect(calls.every((args) => args.includes("owner/timber"))).toBe(true);
    expect(calls.some((args) => args.includes("--match-head-commit") && args.includes("deadbeef"))).toBe(true);
  });

  it("closes the open PR of a branch with a comment, in the target's repo", async () => {
    const calls: (readonly string[])[] = [];
    const run: Runner = async (_file, args) => {
      calls.push(args);
      const pr = { number: 7, headRefOid: "deadbeef", state: "OPEN", url: "u" };
      return { stdout: args.includes("list") ? JSON.stringify([pr]) : "", stderr: "" };
    };
    await createWorkflowOps(options({ run })).closePr("proofshift/k1", "superseded — ProofShift");
    const close = calls.find((args) => args.includes("close"));
    expect(close).toEqual(["pr", "close", "7", "--repo", "owner/timber", "--comment", "superseded — ProofShift"]);
    expect(close).not.toContain("--delete-branch");
  });

  it("asks SonarQube each time whether the record's issue is still open", async () => {
    const opts = options();
    const ops = createWorkflowOps(opts);
    const record = { sonarIssueKey: "AX1" } as Parameters<typeof ops.isSonarIssueOpen>[0];
    opts.sonar.searchIssues.mockResolvedValueOnce([{ key: "AX1" } as never]).mockResolvedValueOnce([{ key: "AX2" } as never]);
    expect(await ops.isSonarIssueOpen(record)).toBe(true);
    expect(await ops.isSonarIssueOpen(record)).toBe(false);
    expect(opts.sonar.searchIssues).toHaveBeenCalledTimes(2);
    expect(opts.sonar.searchIssues).toHaveBeenCalledWith("owner_timber", {
      types: TARGET.issue_filter.types,
      maxSeverity: TARGET.issue_filter.max_severity,
    });
  });

  it("reads the latest analysis of the base branch from the target's Sonar project", async () => {
    const opts = options();
    expect(await createWorkflowOps(opts).getLatestAnalysisRevision()).toBe("tip1234");
    expect(opts.sonar.getLatestAnalysisRevision).toHaveBeenCalledWith("owner_timber");
  });

  it("reads the gate, the analysis and the PR's issues from the target's Sonar project", async () => {
    const opts = options();
    const ops = createWorkflowOps(opts);
    await ops.getPullRequestGate(7);
    await ops.getPullRequestAnalysis(7);
    await ops.getPullRequestIssues(7);
    expect(opts.sonar.getPullRequestGate).toHaveBeenCalledWith("owner_timber", 7);
    expect(opts.sonar.getPullRequestAnalysis).toHaveBeenCalledWith("owner_timber", 7);
    expect(opts.sonar.searchIssues).toHaveBeenCalledWith("owner_timber", {
      types: ["CODE_SMELL", "BUG", "VULNERABILITY"],
      maxSeverity: "BLOCKER",
      pullRequest: 7,
    });
  });

  it("reads a file's cognitive complexity on the base branch and in the PR", async () => {
    const opts = options();
    const ops = createWorkflowOps(opts);
    expect(await ops.getFileComplexity?.(7, "src/a.ts")).toEqual({ base: 30, head: 24 });
    expect(opts.sonar.getMeasures).toHaveBeenCalledWith("owner_timber:src/a.ts", ["cognitive_complexity"], { branch: "main" });
    expect(opts.sonar.getMeasures).toHaveBeenCalledWith("owner_timber:src/a.ts", ["cognitive_complexity"], { pullRequest: 7 });
  });

  it("leaves a side without a number undefined", async () => {
    const opts = options();
    opts.sonar.getMeasures.mockResolvedValue({} as never);
    expect(await createWorkflowOps(opts).getFileComplexity?.(7, "src/a.ts")).toEqual({ base: undefined, head: undefined });
  });

  it("passes the fix context loader and the Tirion deps through", async () => {
    const opts = options();
    const ops = createWorkflowOps(opts);
    expect(ops.loadFixContext).toBe(opts.loadFixContext);
  });
});
