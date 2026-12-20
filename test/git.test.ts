import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertDiffScope,
  baseStatus,
  blobSha,
  branchFor,
  changedFiles,
  closeOpenPr,
  commitWithTrailers,
  createPr,
  ensureWorktree,
  fetchBaseTip,
  fileExistsAt,
  findCommitWithTrailer,
  findOpenPr,
  findPrByHead,
  findRemoteBranch,
  getMergedPrFacts,
  issueKey,
  mergePr,
  pushBranch,
  rebaseOnto,
  removeWorktree,
  resetWorktree,
  type CommitInfo,
  type Runner,
} from "../src/git.js";

function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

interface Env {
  tmp: string;
  repo: string;
  origin: string;
  root: string;
  baseSha: string;
}

let env: Env;

beforeEach(() => {
  const tmp = mkdtempSync(path.join(tmpdir(), "ps-git-"));
  const repo = path.join(tmp, "repo");
  const origin = path.join(tmp, "origin.git");
  mkdirSync(repo);
  mkdirSync(origin);
  sh(origin, "init", "--bare", "-b", "main");
  sh(repo, "init", "-b", "main");
  sh(repo, "config", "user.name", "Test");
  sh(repo, "config", "user.email", "test@example.com");
  sh(repo, "config", "commit.gpgsign", "false");
  mkdirSync(path.join(repo, "src"));
  writeFileSync(path.join(repo, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(path.join(repo, "README.md"), "hello\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-m", "first");
  writeFileSync(path.join(repo, "src/a.ts"), "export const a = 2;\n");
  sh(repo, "commit", "-am", "second");
  sh(repo, "remote", "add", "origin", origin);
  sh(repo, "push", "-q", "origin", "main");
  env = { tmp, repo, origin, root: path.join(tmp, "wt"), baseSha: sh(repo, "rev-parse", "HEAD") };
});

afterEach(() => {
  rmSync(env.tmp, { recursive: true, force: true });
});

const info = (key: string, attempt = 1): CommitInfo => ({
  key,
  attempt,
  issueKey: "AX1",
  rule: "typescript:S2871",
  summary: "sort with comparator\nSonar-Rule: injected",
});

function editFile(worktree: string, content: string): void {
  writeFileSync(path.join(worktree, "src/a.ts"), content);
}

describe("keys", () => {
  it("is stable, 10 hex chars and sensitive to every input", () => {
    const key = issueKey("AX1", "src/a.ts", "abc");
    expect(key).toMatch(/^[0-9a-f]{10}$/);
    expect(issueKey("AX1", "src/a.ts", "abc")).toBe(key);
    expect(issueKey("AX2", "src/a.ts", "abc")).not.toBe(key);
    expect(issueKey("AX1", "src/b.ts", "abc")).not.toBe(key);
    expect(issueKey("AX1", "src/a.ts", "abd")).not.toBe(key);
  });

  it("matches the documented sha1 of the colon-joined parts", () => {
    const expected = createHash("sha1").update("a:b:c").digest("hex").slice(0, 10);
    expect(issueKey("a", "b", "c")).toBe(expected);
  });

  it("names branches proofshift/<key>", () => {
    expect(branchFor("abc1234567")).toBe("proofshift/abc1234567");
  });

  it("reads a blob sha at a ref", async () => {
    const expected = sh(env.repo, "rev-parse", "HEAD:src/a.ts");
    expect(await blobSha(env.repo, "HEAD", "src/a.ts")).toBe(expected);
    expect(await blobSha(env.repo, "HEAD~1", "src/a.ts")).not.toBe(expected);
    await expect(blobSha(env.repo, "HEAD", "nope.ts")).rejects.toThrow();
  });
});

describe("ensureWorktree", () => {
  it("is idempotent: same path, branch and HEAD", async () => {
    const first = await ensureWorktree(env.repo, "k1", env.baseSha, env.root);
    const second = await ensureWorktree(env.repo, "k1", env.baseSha, env.root);
    expect(second).toBe(first);
    expect(first).toBe(path.join(env.root, "k1"));
    expect(sh(first, "rev-parse", "--abbrev-ref", "HEAD")).toBe("proofshift/k1");
    expect(sh(first, "rev-parse", "HEAD")).toBe(env.baseSha);
  });

  it("repairs a wrong HEAD and a detached HEAD", async () => {
    const wt = await ensureWorktree(env.repo, "k2", env.baseSha, env.root);
    sh(wt, "reset", "--hard", "HEAD~1");
    await ensureWorktree(env.repo, "k2", env.baseSha, env.root);
    expect(sh(wt, "rev-parse", "HEAD")).toBe(env.baseSha);
    sh(wt, "checkout", "--detach");
    await ensureWorktree(env.repo, "k2", env.baseSha, env.root);
    expect(sh(wt, "rev-parse", "--abbrev-ref", "HEAD")).toBe("proofshift/k2");
  });

  it("keeps work committed after base", async () => {
    const wt = await ensureWorktree(env.repo, "k3", env.baseSha, env.root);
    editFile(wt, "export const a = 3;\n");
    const sha = await commitWithTrailers(wt, info("k3"));
    await ensureWorktree(env.repo, "k3", env.baseSha, env.root);
    expect(sh(wt, "rev-parse", "HEAD")).toBe(sha);
  });

  it("recreates a deleted worktree directory and reuses the branch", async () => {
    const wt = await ensureWorktree(env.repo, "k4", env.baseSha, env.root);
    editFile(wt, "export const a = 4;\n");
    const sha = await commitWithTrailers(wt, info("k4"));
    rmSync(wt, { recursive: true, force: true });
    expect(await ensureWorktree(env.repo, "k4", env.baseSha, env.root)).toBe(wt);
    expect(sh(wt, "rev-parse", "HEAD")).toBe(sha);
  });

  it("adopts an unregistered leftover directory", async () => {
    mkdirSync(path.join(env.root, "k5"), { recursive: true });
    writeFileSync(path.join(env.root, "k5", "junk"), "x");
    const wt = await ensureWorktree(env.repo, "k5", env.baseSha, env.root);
    expect(existsSync(path.join(wt, "junk"))).toBe(false);
    expect(sh(wt, "rev-parse", "HEAD")).toBe(env.baseSha);
  });

  it("resets and removes worktrees idempotently", async () => {
    const wt = await ensureWorktree(env.repo, "k6", env.baseSha, env.root);
    editFile(wt, "changed\n");
    writeFileSync(path.join(wt, "new.txt"), "n");
    await resetWorktree(wt, env.baseSha);
    expect(await changedFiles(wt, env.baseSha)).toEqual([]);
    await removeWorktree(env.repo, wt);
    await removeWorktree(env.repo, wt);
    expect(existsSync(wt)).toBe(false);
    expect(sh(env.repo, "worktree", "list")).not.toContain("k6");
  });
});

describe("trailer commits", () => {
  it("finds the trailer commit after a simulated crash", async () => {
    const wt = await ensureWorktree(env.repo, "k7", env.baseSha, env.root);
    expect(await findCommitWithTrailer(wt, "proofshift/k7", "k7", env.baseSha)).toBeUndefined();
    editFile(wt, "export const a = 7;\n");
    const sha = await commitWithTrailers(wt, info("k7", 2));
    // "Crash": nothing is carried over; everything is rediscovered from git.
    const again = await ensureWorktree(env.repo, "k7", env.baseSha, env.root);
    expect(await findCommitWithTrailer(again, "proofshift/k7", "k7")).toBe(sha);
    expect(await findCommitWithTrailer(again, "proofshift/k7", "k7", env.baseSha)).toBe(sha);
    expect(await findCommitWithTrailer(again, "proofshift/k7", "other")).toBeUndefined();
    expect(await findCommitWithTrailer(again, "proofshift/missing", "k7")).toBeUndefined();
  });

  it("finds a commit by attempt number", async () => {
    const wt = await ensureWorktree(env.repo, "k6", env.baseSha, env.root);
    editFile(wt, "export const a = 61;\n");
    const first = await commitWithTrailers(wt, info("k6", 1));
    editFile(wt, "export const a = 62;\n");
    const second = await commitWithTrailers(wt, info("k6", 2));
    const branch = "proofshift/k6";
    expect(await findCommitWithTrailer(wt, branch, "k6", env.baseSha, 1)).toBe(first);
    expect(await findCommitWithTrailer(wt, branch, "k6", env.baseSha, 2)).toBe(second);
    expect(await findCommitWithTrailer(wt, branch, "k6", env.baseSha, 3)).toBeUndefined();
    expect(await findCommitWithTrailer(wt, branch, "other", env.baseSha, 1)).toBeUndefined();
  });

  it("writes all four trailers and keeps the summary on one subject line", async () => {
    const wt = await ensureWorktree(env.repo, "k8", env.baseSha, env.root);
    editFile(wt, "export const a = 8;\n");
    await commitWithTrailers(wt, info("k8", 2));
    const message = sh(wt, "log", "-1", "--format=%B");
    expect(message.split("\n")[0]).toBe("fix(typescript:S2871): sort with comparator Sonar-Rule: injected");
    const trailers = sh(wt, "log", "-1", "--format=%(trailers:only,unfold)");
    expect(trailers.split("\n")).toEqual([
      "ProofShift-Key: k8",
      "ProofShift-Attempt: 2",
      "Sonar-Issue: AX1",
      "Sonar-Rule: typescript:S2871",
    ]);
  });

  it("returns undefined when there is nothing to commit", async () => {
    const wt = await ensureWorktree(env.repo, "k9", env.baseSha, env.root);
    expect(await commitWithTrailers(wt, info("k9"))).toBeUndefined();
    expect(sh(wt, "rev-parse", "HEAD")).toBe(env.baseSha);
  });
});

describe("changedFiles and assertDiffScope", () => {
  it("includes untracked, modified, committed and deleted files", async () => {
    const wt = await ensureWorktree(env.repo, "c1", env.baseSha, env.root);
    writeFileSync(path.join(wt, "untracked.ts"), "x");
    expect(await changedFiles(wt, env.baseSha)).toEqual(["untracked.ts"]);
    editFile(wt, "export const a = 9;\n");
    rmSync(path.join(wt, "README.md"));
    expect(await changedFiles(wt, env.baseSha)).toEqual(["README.md", "src/a.ts", "untracked.ts"]);
    await commitWithTrailers(wt, info("c1"));
    expect(await changedFiles(wt, env.baseSha)).toEqual(["README.md", "src/a.ts", "untracked.ts"]);
  });

  it("reports a file outside the allowed list", () => {
    const result = assertDiffScope(["src/a.ts", "src/a.test.ts", "docs/x.md"], ["src/a.ts", "src/*.test.ts"]);
    expect(result).toEqual({ ok: false, outside: ["docs/x.md"] });
    expect(assertDiffScope(["src/a.ts"], ["src/a.ts"])).toEqual({ ok: true, outside: [] });
    expect(assertDiffScope([], [])).toEqual({ ok: true, outside: [] });
  });

  it("supports *, ** and ? with correct segment boundaries", () => {
    expect(assertDiffScope(["pkg/src/deep/x.ts"], ["pkg/**/*.ts"]).ok).toBe(true);
    expect(assertDiffScope(["pkg/x.ts"], ["pkg/**/*.ts"]).ok).toBe(true);
    expect(assertDiffScope(["pkg/src/x.ts"], ["pkg/*.ts"]).ok).toBe(false);
    expect(assertDiffScope(["a1.ts"], ["a?.ts"]).ok).toBe(true);
    expect(assertDiffScope(["a/b.ts"], ["a?b.ts"]).ok).toBe(false);
    expect(assertDiffScope(["src/a.ts"], ["src/"]).ok).toBe(true);
    expect(assertDiffScope(["srcxa.ts"], ["src.a.ts"]).ok).toBe(false);
    expect(assertDiffScope(["./src/a.ts"], ["./src/a.ts"]).ok).toBe(true);
  });
});

describe("remote", () => {
  it("pushes twice without error and finds the remote branch", async () => {
    const wt = await ensureWorktree(env.repo, "p1", env.baseSha, env.root);
    expect(await findRemoteBranch(env.repo, "proofshift/p1")).toBeUndefined();
    editFile(wt, "export const a = 10;\n");
    const sha = await commitWithTrailers(wt, info("p1"));
    await pushBranch(wt, "proofshift/p1");
    await pushBranch(wt, "proofshift/p1");
    expect(await findRemoteBranch(env.repo, "proofshift/p1")).toBe(sha);
  });

  it("overwrites our own branch after a retry rewrote history", async () => {
    const wt = await ensureWorktree(env.repo, "p2", env.baseSha, env.root);
    editFile(wt, "export const a = 11;\n");
    await commitWithTrailers(wt, info("p2", 1));
    await pushBranch(wt, "proofshift/p2");
    await resetWorktree(wt, env.baseSha);
    editFile(wt, "export const a = 12;\n");
    const second = await commitWithTrailers(wt, info("p2", 2));
    await pushBranch(wt, "proofshift/p2");
    expect(await findRemoteBranch(env.repo, "proofshift/p2")).toBe(second);
  });

  it("never force-pushes branches outside proofshift/*", async () => {
    const wt = await ensureWorktree(env.repo, "p3", env.baseSha, env.root);
    sh(wt, "checkout", "-b", "feature/x");
    editFile(wt, "export const a = 13;\n");
    sh(wt, "commit", "-am", "x");
    await pushBranch(wt, "feature/x");
    sh(wt, "reset", "--hard", env.baseSha);
    editFile(wt, "export const a = 14;\n");
    sh(wt, "commit", "-am", "y");
    await expect(pushBranch(wt, "feature/x")).rejects.toThrow();
  });
});

/** Moves `origin/main` on: commits `file` on the clone's main and pushes it. */
function moveMain(file: string, content: string): string {
  writeFileSync(path.join(env.repo, file), content);
  sh(env.repo, "add", "-A");
  sh(env.repo, "commit", "-m", `main moves: ${file}`);
  sh(env.repo, "push", "-q", "origin", "main");
  return sh(env.repo, "rev-parse", "HEAD");
}

describe("a base branch that moved", () => {
  it("compares the tip of origin/main with where the branch forked", async () => {
    const wt = await ensureWorktree(env.repo, "m1", env.baseSha, env.root);
    expect(await baseStatus(wt, "main")).toEqual({ tip: env.baseSha, mergeBase: env.baseSha });
    const tip = moveMain("README.md", "hello again\n");
    expect(await baseStatus(wt, "main")).toEqual({ tip, mergeBase: env.baseSha });
  });

  it("fetches the tip of origin/main without a worktree, and knows which files the tip holds", async () => {
    expect(await fetchBaseTip(env.repo, "main")).toBe(env.baseSha);
    const other = path.join(env.tmp, "other"); // someone else pushes: this clone has not seen it
    sh(env.tmp, "clone", "-q", env.origin, other);
    sh(other, "config", "user.name", "Other");
    sh(other, "config", "user.email", "other@example.com");
    sh(other, "config", "commit.gpgsign", "false");
    writeFileSync(path.join(other, "docs.md"), "new\n");
    sh(other, "add", "-A");
    sh(other, "commit", "-m", "docs");
    sh(other, "push", "-q", "origin", "main");
    const tip = sh(other, "rev-parse", "HEAD");
    expect(sh(env.repo, "rev-parse", "origin/main")).toBe(env.baseSha);
    expect(await fetchBaseTip(env.repo, "main")).toBe(tip);
    expect(await fileExistsAt(env.repo, tip, "docs.md")).toBe(true);
    expect(await fileExistsAt(env.repo, env.baseSha, "docs.md")).toBe(false);
    expect(await fileExistsAt(env.repo, tip, "src/a.ts")).toBe(true);
  });

  it("rebases onto the new tip when nothing conflicts", async () => {
    const wt = await ensureWorktree(env.repo, "m2", env.baseSha, env.root);
    editFile(wt, "export const a = 20;\n");
    await commitWithTrailers(wt, info("m2"));
    const tip = moveMain("README.md", "hello again\n");
    expect(await rebaseOnto(wt, tip)).toBe("clean");
    expect(sh(wt, "rev-parse", "HEAD~1")).toBe(tip);
    expect((await baseStatus(wt, "main")).mergeBase).toBe(tip);
  });

  it("aborts the rebase on a conflict and leaves the branch as it was", async () => {
    const wt = await ensureWorktree(env.repo, "m3", env.baseSha, env.root);
    editFile(wt, "export const a = 21;\n");
    const mine = await commitWithTrailers(wt, info("m3"));
    const tip = moveMain("src/a.ts", "export const a = 22;\n");
    expect(await rebaseOnto(wt, tip)).toBe("conflict");
    expect(sh(wt, "rev-parse", "HEAD")).toBe(mine);
    expect(sh(wt, "status", "--porcelain")).toBe("");
    expect(sh(wt, "rev-parse", "--abbrev-ref", "HEAD")).toBe("proofshift/m3");
    expect(existsSync(sh(wt, "rev-parse", "--absolute-git-dir") + "/rebase-merge")).toBe(false);
  });

  it("throws, after aborting, for a failure that is not a conflict", async () => {
    const wt = await ensureWorktree(env.repo, "m4", env.baseSha, env.root);
    await expect(rebaseOnto(wt, "f".repeat(40))).rejects.toThrow();
    expect(existsSync(sh(wt, "rev-parse", "--absolute-git-dir") + "/rebase-merge")).toBe(false);
  });
});

type Call = { file: string; args: readonly string[] };

function fakeGh(handler: (args: readonly string[]) => string): { run: Runner; calls: Call[] } {
  const calls: Call[] = [];
  const run: Runner = async (file, args) => {
    calls.push({ file, args });
    return { stdout: handler(args), stderr: "" };
  };
  return { run, calls };
}

const pr = (overrides: Record<string, unknown> = {}) => ({
  number: 7,
  headRefOid: "deadbeef",
  state: "OPEN",
  url: "https://example.test/pr/7",
  ...overrides,
});

const prInput = { branch: "proofshift/k", base: "main", title: "t", body: "b" };

describe("gh helpers (fake runner)", () => {
  it("queries by head with the documented JSON fields", async () => {
    const { run, calls } = fakeGh(() => JSON.stringify([pr()]));
    expect(await findOpenPr("o/r", "proofshift/k", run)).toEqual(pr());
    expect(calls[0]?.file).toBe("gh");
    expect(calls[0]?.args).toEqual(expect.arrayContaining(["pr", "list", "--head", "proofshift/k", "--json", "number,headRefOid,state,url"]));
    expect(calls[0]?.args).toEqual(expect.arrayContaining(["--state", "open"]));
  });

  it("returns undefined when no PR exists", async () => {
    const { run } = fakeGh(() => "[]");
    expect(await findOpenPr("o/r", "b", run)).toBeUndefined();
    expect(await findPrByHead("o/r", "b", run)).toBeUndefined();
  });

  it("prefers open, then merged, then newest closed PR by head", async () => {
    const list = [pr({ number: 9, state: "CLOSED" }), pr({ number: 8, state: "MERGED" }), pr({ number: 5, state: "OPEN" })];
    const { run } = fakeGh(() => JSON.stringify(list));
    expect((await findPrByHead("o/r", "b", run))?.number).toBe(5);
    const noOpen = fakeGh(() => JSON.stringify(list.slice(0, 2)));
    expect((await findPrByHead("o/r", "b", noOpen.run))?.number).toBe(8);
  });

  it("createPr does not create when a PR exists", async () => {
    const { run, calls } = fakeGh(() => JSON.stringify([pr()]));
    expect(await createPr("o/r", prInput, run)).toEqual(pr());
    expect(calls.some((c) => c.args.includes("create"))).toBe(false);
  });

  it("createPr creates once when none exists, then returns it", async () => {
    let created = false;
    const { run, calls } = fakeGh((args) => {
      if (args.includes("create")) {
        created = true;
        return "https://example.test/pr/7\n";
      }
      return created ? JSON.stringify([pr()]) : "[]";
    });
    expect(await createPr("o/r", prInput, run)).toEqual(pr());
    expect(calls.filter((c) => c.args.includes("create"))).toHaveLength(1);
    // Second call (e.g. after a crash) finds the PR instead of creating another.
    await createPr("o/r", prInput, run);
    expect(calls.filter((c) => c.args.includes("create"))).toHaveLength(1);
  });

  it("closeOpenPr closes the open PR of a branch with the comment, and never deletes the branch", async () => {
    const { run, calls } = fakeGh((args) => (args.includes("list") ? JSON.stringify([pr()]) : ""));
    expect(await closeOpenPr("o/r", "proofshift/k", "why — ProofShift", run)).toBe(7);
    const close = calls.find((c) => c.args.includes("close"));
    expect(close?.args).toEqual(["pr", "close", "7", "--repo", "o/r", "--comment", "why — ProofShift"]);
  });

  it("closeOpenPr does nothing when no PR of the branch is open", async () => {
    const { run, calls } = fakeGh(() => "[]");
    expect(await closeOpenPr("o/r", "proofshift/k", "why", run)).toBeUndefined();
    expect(calls.some((c) => c.args.includes("close"))).toBe(false);
  });

  it("mergePr passes --squash and --match-head-commit", async () => {
    const { run, calls } = fakeGh((args) => (args.includes("view") ? '{"state":"OPEN"}' : ""));
    expect(await mergePr("o/r", 7, "deadbeef", run)).toBe("merged");
    const merge = calls.find((c) => c.args.includes("merge"));
    expect(merge?.args).toEqual(expect.arrayContaining(["--squash", "--match-head-commit", "deadbeef", "7"]));
    expect(merge?.args[merge.args.indexOf("--match-head-commit") + 1]).toBe("deadbeef");
  });

  it("getMergedPrFacts reads the merge commit and the number of changed files", async () => {
    const { run, calls } = fakeGh(() => '{"mergeCommit":{"oid":"abc123"},"changedFiles":0}');
    expect(await getMergedPrFacts("o/r", 7, run)).toEqual({ mergeCommit: "abc123", changedFiles: 0 });
    expect(calls[0]?.args).toEqual(["pr", "view", "7", "--repo", "o/r", "--json", "mergeCommit,changedFiles"]);
    const open = fakeGh(() => '{"mergeCommit":null}');
    expect(await getMergedPrFacts("o/r", 7, open.run)).toEqual({ mergeCommit: undefined, changedFiles: undefined });
  });

  it("mergePr reports already-merged without merging", async () => {
    const { run, calls } = fakeGh(() => '{"state":"MERGED"}');
    expect(await mergePr("o/r", 7, "deadbeef", run)).toBe("already-merged");
    expect(calls.some((c) => c.args.includes("merge"))).toBe(false);
  });

  it("mergePr treats a failed merge that actually landed as already-merged, else rethrows", async () => {
    let views = 0;
    const landed: Runner = async (_file, args) => {
      if (args.includes("merge")) throw new Error("boom");
      views++;
      return { stdout: views === 1 ? '{"state":"OPEN"}' : '{"state":"MERGED"}', stderr: "" };
    };
    expect(await mergePr("o/r", 7, "deadbeef", landed)).toBe("already-merged");
    const stale: Runner = async (_file, args) => {
      if (args.includes("merge")) throw new Error("head commit mismatch");
      return { stdout: '{"state":"OPEN"}', stderr: "" };
    };
    await expect(mergePr("o/r", 7, "deadbeef", stale)).rejects.toThrow("head commit mismatch");
  });
});
