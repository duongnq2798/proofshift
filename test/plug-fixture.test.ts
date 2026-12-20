import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { FakeGitHub, FakeSonar, createFixture, loadFixtureOverrides, type FixturePaths } from "../src/plug-fixture.js";
import { mergeCommitsBySha, takeSnapshot } from "../src/plug-probe.js";
import { defaultRunner, type Runner } from "../src/git.js";

const exec = promisify(execFile);
const BRANCH = "proofshift/abc123";

let dir: string;
let paths: FixturePaths;

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await exec("git", args, { cwd })).stdout;
}

/** A trailer commit on `BRANCH`, pushed to the fixture's remote. */
async function pushFixBranch(): Promise<void> {
  await git(paths.repoDir, "checkout", "-b", BRANCH);
  await writeFile(path.join(paths.repoDir, "src", "sort-1.ts"), "export const fixed = true;\n");
  await git(paths.repoDir, "commit", "-am", "fix\n\nProofShift-Key: abc123\nProofShift-Attempt: 1\nSonar-Issue: FIXTURE-1");
  await git(paths.repoDir, "push", "origin", BRANCH);
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "ps-fixture-test-"));
  paths = await createFixture({ dir, issues: 2 });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("createFixture", () => {
  it("builds a loadable config, two sort() issues, a pushed main and an executable fake Tirion", async () => {
    const config = await loadConfig(paths.configFile);
    expect(config.targets[0]?.workdir).toBe("repo");
    expect(await readFile(path.join(paths.repoDir, "src", "sort-2.ts"), "utf8")).toContain(".sort()");
    expect((await git(paths.originDir, "rev-parse", "refs/heads/main")).trim()).toHaveLength(40);
    expect((await stat(paths.tirionBin)).mode & 0o111).not.toBe(0);
    const overrides = await loadFixtureOverrides(dir);
    expect(await overrides.sonar?.searchIssues("p", { types: ["CODE_SMELL"], maxSeverity: "CRITICAL" })).toHaveLength(2);
  });
});

describe("FakeGitHub", () => {
  it("creates a PR once per branch, lists it, and merges only the expected head", async () => {
    await pushFixBranch();
    const github = new FakeGitHub(paths.githubFile, paths.originDir);
    const create = ["pr", "create", "--repo", "o/r", "--head", BRANCH, "--base", "main", "--title", "t", "--body", "b"];
    await github.run("gh", create);
    await expect(github.run("gh", create)).rejects.toThrow(/already exists/);
    const list = async (state: string) =>
      JSON.parse((await github.run("gh", ["pr", "list", "--repo", "o/r", "--head", BRANCH, "--state", state, "--json", "x"])).stdout) as { number: number; state: string; headRefOid: string }[];
    const [pr] = await list("open");
    expect(pr).toMatchObject({ number: 1, state: "OPEN" });
    await expect(github.run("gh", ["pr", "merge", "1", "--repo", "o/r", "--squash", "--match-head-commit", "0".repeat(40)])).rejects.toThrow(/modified/);
    await github.run("gh", ["pr", "merge", "1", "--repo", "o/r", "--squash", "--match-head-commit", pr?.headRefOid ?? ""]);
    expect(await list("open")).toEqual([]);
    expect((await list("all"))[0]?.state).toBe("MERGED");
    const view = await github.run("gh", ["pr", "view", "1", "--repo", "o/r", "--json", "state"]);
    expect(JSON.parse(view.stdout)).toEqual({ state: "MERGED" });
  });

  it("closes an open PR and keeps its branch on the remote", async () => {
    await pushFixBranch();
    const github = new FakeGitHub(paths.githubFile, paths.originDir);
    await github.run("gh", ["pr", "create", "--head", BRANCH]);
    await github.run("gh", ["pr", "close", "1", "--repo", "o/r", "--comment", "superseded"]);
    expect((await github.read())[0]?.state).toBe("CLOSED");
    expect((await git(paths.originDir, "rev-parse", `refs/heads/${BRANCH}`)).trim()).toHaveLength(40);
    await expect(github.run("gh", ["pr", "close", "1"])).rejects.toThrow(/already CLOSED/);
  });

  it("keeps its PRs in a file, so a new instance (a restarted crew) sees them", async () => {
    await pushFixBranch();
    await new FakeGitHub(paths.githubFile, paths.originDir).run("gh", ["pr", "create", "--head", BRANCH]);
    expect(await new FakeGitHub(paths.githubFile, paths.originDir).read()).toHaveLength(1);
  });

  it("refuses commands it does not know, and a branch that is not on the remote", async () => {
    const github = new FakeGitHub(paths.githubFile, paths.originDir);
    await expect(github.run("git", [])).rejects.toThrow(/only answers gh/);
    await expect(github.run("gh", ["issue", "list"])).rejects.toThrow(/unsupported/);
    await expect(github.run("gh", ["pr", "reopen"])).rejects.toThrow(/unsupported/);
    await expect(github.run("gh", ["pr", "create", "--head", "proofshift/none"])).rejects.toThrow(/not on the remote/);
    await expect(github.run("gh", ["pr", "view", "9"])).rejects.toThrow(/no pull request/);
  });
});

describe("mergeCommitsBySha", () => {
  const commit = { sha: "a".repeat(40), key: "k", attempt: 1, subject: "s" };

  it("keeps one entry per sha and onBase if any copy has it, in either order", () => {
    expect(mergeCommitsBySha([commit, { ...commit, onBase: true }])).toEqual([{ ...commit, onBase: true }]);
    expect(mergeCommitsBySha([{ ...commit, onBase: true }, commit])).toEqual([{ ...commit, onBase: true }]);
  });

  it("keeps distinct shas apart", () => {
    const other = { ...commit, sha: "c".repeat(40) };
    expect(mergeCommitsBySha([commit, other])).toEqual([commit, other]);
  });
});

describe("FakeSonar", () => {
  it("reports no analysis until the delay has passed, then a passing gate for the PR head", async () => {
    await pushFixBranch();
    let now = new Date("2026-01-01T00:00:00Z");
    const github = new FakeGitHub(paths.githubFile, paths.originDir, () => now);
    await github.run("gh", ["pr", "create", "--head", BRANCH]);
    const sonar = new FakeSonar([], github, 3000, () => now);
    expect(await sonar.getPullRequestAnalysis("p", 1)).toBeUndefined();
    expect((await sonar.getPullRequestGate("p", 1)).status).toBe("NONE");
    now = new Date("2026-01-01T00:00:04Z");
    const head = (await git(paths.originDir, "rev-parse", `refs/heads/${BRANCH}`)).trim();
    expect(await sonar.getPullRequestAnalysis("p", 1)).toMatchObject({ gateStatus: "OK", commitSha: head });
    expect((await sonar.getPullRequestGate("p", 1)).status).toBe("OK");
    expect(await sonar.getPullRequestAnalysis("p", 99)).toBeUndefined();
    expect(await sonar.searchIssues("p", { pullRequest: 1 })).toEqual([]);
  });

  it("is never behind on the base branch: its latest analysis is the tip of main", async () => {
    const sonar = new FakeSonar([], new FakeGitHub(paths.githubFile, paths.originDir), 0);
    expect(await sonar.getLatestAnalysisRevision()).toBe((await git(paths.originDir, "rev-parse", "refs/heads/main")).trim());
  });
});

describe("takeSnapshot", () => {
  it("sees branches, trailer commits and PRs of proofshift/* only", async () => {
    const github = new FakeGitHub(paths.githubFile, paths.originDir);
    const run: Runner = (file, args, options) => (file === "gh" ? github.run(file, args, options) : defaultRunner(file, args, options));
    const options = { repoDir: paths.repoDir, repoSlug: "o/r", run };
    expect(await takeSnapshot(options)).toEqual({ localBranches: [], remoteBranches: [], prs: [], commits: [] });
    await pushFixBranch();
    await github.run("gh", ["pr", "create", "--head", BRANCH]);
    const snapshot = await takeSnapshot(options);
    expect(snapshot.localBranches).toEqual([BRANCH]);
    expect(snapshot.remoteBranches).toEqual([BRANCH]);
    expect(snapshot.prs).toEqual([{ number: 1, branch: BRANCH, state: "OPEN" }]);
    expect(snapshot.commits).toEqual([{ sha: expect.stringMatching(/^[0-9a-f]{40}$/) as string, key: "abc123", attempt: 1, subject: "fix", sonarIssue: "FIXTURE-1" }]);
  });

  it("sees a trailer commit on the base branch, marked onBase, with its subject", async () => {
    const run: Runner = (file, args, options) => defaultRunner(file, args, options);
    await writeFile(path.join(paths.repoDir, "src", "sort-1.ts"), "export const squashed = true;\n");
    await git(paths.repoDir, "commit", "-am", "fix (#7)\n\nProofShift-Key: abc123\nProofShift-Attempt: 1");
    await git(paths.repoDir, "push", "origin", "main");
    const snapshot = await takeSnapshot({ repoDir: paths.repoDir, repoSlug: "o/r", run });
    expect(snapshot.commits).toEqual([{ sha: expect.stringMatching(/^[0-9a-f]{40}$/) as string, key: "abc123", attempt: 1, subject: "fix (#7)", onBase: true }]);
  });

  it("lists the squash commit of an earlier key once when a later key's branch is rebased onto it (P12j)", async () => {
    const run: Runner = (file, args, options) => defaultRunner(file, args, options);
    await writeFile(path.join(paths.repoDir, "src", "sort-1.ts"), "export const squashed = true;\n");
    await git(paths.repoDir, "commit", "-am", "fix (#7)\n\nProofShift-Key: early1\nProofShift-Attempt: 1");
    await git(paths.repoDir, "push", "origin", "main");
    await git(paths.repoDir, "checkout", "-b", "proofshift/late22");
    await writeFile(path.join(paths.repoDir, "src", "sort-2.ts"), "export const later = true;\n");
    await git(paths.repoDir, "commit", "-am", "later\n\nProofShift-Key: late22\nProofShift-Attempt: 1");
    await git(paths.repoDir, "push", "origin", "proofshift/late22");
    const snapshot = await takeSnapshot({ repoDir: paths.repoDir, repoSlug: "o/r", run });
    expect(snapshot.commits.map((commit) => [commit.key, commit.onBase ?? false])).toEqual([
      ["late22", false],
      ["early1", true],
    ]);
  });

  it("returns an empty snapshot when there is no clone", async () => {
    const run: Runner = () => Promise.reject(new Error("nothing here"));
    expect(await takeSnapshot({ repoDir: path.join(dir, "missing"), repoSlug: "o/r", run })).toEqual({
      localBranches: [],
      remoteBranches: [],
      prs: [],
      commits: [],
    });
  });
});
