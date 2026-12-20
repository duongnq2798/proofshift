import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const execFileAsync = promisify(execFile);

export const KEY_LENGTH = 10;
export const BRANCH_PREFIX = "proofshift/";
export const REMOTE = "origin";
export const TRAILER_KEY = "ProofShift-Key";
export const TRAILER_ATTEMPT = "ProofShift-Attempt";
export const TRAILER_SONAR_ISSUE = "Sonar-Issue";
export const TRAILER_SONAR_RULE = "Sonar-Rule";

const MAX_BUFFER = 64 * 1024 * 1024;

/** Runs an executable without a shell. Injected in tests to fake `gh`. */
export type Runner = (
  file: string,
  args: readonly string[],
  options?: { cwd?: string },
) => Promise<{ stdout: string; stderr: string }>;

export const defaultRunner: Runner = async (file, args, options = {}) => {
  const { stdout, stderr } = await execFileAsync(file, [...args], {
    cwd: options.cwd,
    maxBuffer: MAX_BUFFER,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return { stdout, stderr };
};

export interface CommitInfo {
  key: string;
  attempt: number;
  issueKey: string;
  rule: string;
  summary: string;
}

export interface DiffScopeResult {
  ok: boolean;
  outside: string[];
}

export interface PrInfo {
  number: number;
  headRefOid: string;
  state: string;
  url: string;
}

export interface CreatePrInput {
  branch: string;
  base: string;
  title: string;
  body: string;
}

export type MergeOutcome = "merged" | "already-merged";

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await defaultRunner("git", args, { cwd });
  return stdout;
}

/** Runs git in `cwd` and returns stdout; for the setup step, which lives in its own module. */
export const gitOutput = git;

async function gitSucceeds(cwd: string, args: readonly string[]): Promise<boolean> {
  try {
    await git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

function splitNul(output: string): string[] {
  return output.split("\0").filter((item) => item.length > 0);
}

// ---------------------------------------------------------------- keys

export function issueKey(sonarIssueKey: string, filePath: string, baseBlobSha: string): string {
  return createHash("sha1")
    .update(`${sonarIssueKey}:${filePath}:${baseBlobSha}`)
    .digest("hex")
    .slice(0, KEY_LENGTH);
}

export function branchFor(key: string): string {
  return `${BRANCH_PREFIX}${key}`;
}

export async function blobSha(repo: string, ref: string, filePath: string): Promise<string> {
  return (await git(repo, ["rev-parse", "--verify", `${ref}:${filePath}`])).trim();
}

// ------------------------------------------------------------ worktrees

async function canonical(target: string): Promise<string> {
  return realpath(target).catch(() => path.resolve(target));
}

async function isRegistered(repo: string, worktree: string): Promise<boolean> {
  const listing = await git(repo, ["worktree", "list", "--porcelain"]);
  const wanted = await canonical(worktree);
  for (const line of listing.split("\n")) {
    if (line.startsWith("worktree ") && (await canonical(line.slice("worktree ".length))) === wanted) {
      return true;
    }
  }
  return false;
}

async function branchExists(repo: string, branch: string): Promise<boolean> {
  return gitSucceeds(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
}

async function addWorktree(repo: string, worktree: string, branch: string, baseSha: string): Promise<void> {
  if (existsSync(worktree)) {
    // An unregistered leftover directory under our own root: safe to discard.
    await rm(worktree, { recursive: true, force: true });
  }
  if (await branchExists(repo, branch)) {
    await git(repo, ["worktree", "add", worktree, branch]);
  } else {
    await git(repo, ["worktree", "add", "-b", branch, worktree, baseSha]);
  }
}

async function currentBranch(worktree: string): Promise<string> {
  try {
    return (await git(worktree, ["symbolic-ref", "--short", "-q", "HEAD"])).trim();
  } catch {
    return "";
  }
}

async function repairWorktree(worktree: string, branch: string, baseSha: string): Promise<void> {
  if ((await currentBranch(worktree)) !== branch) {
    if (await branchExists(worktree, branch)) {
      await git(worktree, ["checkout", branch]);
    } else {
      await git(worktree, ["checkout", "-B", branch, baseSha]);
    }
  }
  // HEAD may be ahead of base (a crash after commit); anything else is wrong.
  if (!(await gitSucceeds(worktree, ["merge-base", "--is-ancestor", baseSha, "HEAD"]))) {
    await git(worktree, ["reset", "--hard", baseSha]);
  }
}

export async function ensureWorktree(
  repo: string,
  key: string,
  baseSha: string,
  root: string,
): Promise<string> {
  const worktree = path.resolve(root, key);
  const branch = branchFor(key);
  await git(repo, ["worktree", "prune"]);
  if (!(await isRegistered(repo, worktree))) {
    await addWorktree(repo, worktree, branch, baseSha);
  }
  await repairWorktree(worktree, branch, baseSha);
  return worktree;
}

export async function resetWorktree(worktree: string, baseSha: string): Promise<void> {
  await git(worktree, ["reset", "--hard", baseSha]);
  await git(worktree, ["clean", "-fd"]);
}

export async function removeWorktree(repo: string, worktree: string): Promise<void> {
  if (await isRegistered(repo, worktree)) {
    await git(repo, ["worktree", "remove", "--force", worktree]);
  }
  await rm(worktree, { recursive: true, force: true });
  await git(repo, ["worktree", "prune"]);
}

// -------------------------------------------------------------- commits

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Finds a commit on `branch` (optionally only `baseSha..branch`) carrying the key trailer, and, when
 * `attempt` is given, that attempt's trailer as well.
 */
export async function findCommitWithTrailer(
  worktree: string,
  branch: string,
  key: string,
  baseSha?: string,
  attempt?: number,
): Promise<string | undefined> {
  const range = baseSha === undefined ? branch : `${baseSha}..${branch}`;
  const greps = [`--grep=^${TRAILER_KEY}: ${escapeRegExp(key)}$`];
  if (attempt !== undefined) greps.push(`--grep=^${TRAILER_ATTEMPT}: ${attempt}$`, "--all-match");
  try {
    const out = await git(worktree, ["log", range, "-E", ...greps, "--format=%H", "-n", "1"]);
    return out.trim() || undefined;
  } catch {
    return undefined;
  }
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function commitMessage(info: CommitInfo): string[] {
  const subject = oneLine(info.summary) || `fix ${oneLine(info.rule)}`;
  const trailers = [
    `${TRAILER_KEY}: ${info.key}`,
    `${TRAILER_ATTEMPT}: ${info.attempt}`,
    `${TRAILER_SONAR_ISSUE}: ${oneLine(info.issueKey)}`,
    `${TRAILER_SONAR_RULE}: ${oneLine(info.rule)}`,
  ];
  return ["-m", `fix(${oneLine(info.rule)}): ${subject}`, "-m", trailers.join("\n")];
}

export async function commitWithTrailers(worktree: string, info: CommitInfo): Promise<string | undefined> {
  await git(worktree, ["add", "-A"]);
  if (!(await git(worktree, ["status", "--porcelain"])).trim()) {
    return undefined;
  }
  await git(worktree, ["commit", ...commitMessage(info)]);
  return (await git(worktree, ["rev-parse", "HEAD"])).trim();
}

// ----------------------------------------------------------- diff scope

/** Written into a worktree by the per-target `setup` step; never part of a diff. */
export const SETUP_MARKER = ".proofshift-setup.json";

/** Installed dependencies and the setup marker are tooling, not changes. */
export function isSetupArtifact(file: string): boolean {
  const normalized = file.replaceAll("\\", "/").replace(/^\.\//, "");
  return normalized === SETUP_MARKER || normalized.split("/").includes("node_modules");
}

export async function changedFiles(worktree: string, baseSha: string): Promise<string[]> {
  const tracked = await git(worktree, ["diff", "--name-only", "--no-renames", "-z", baseSha]);
  const untracked = await git(worktree, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const all = new Set([...splitNul(tracked), ...splitNul(untracked)]);
  return [...all].filter((file) => !isSetupArtifact(file)).sort((a, b) => a.localeCompare(b));
}

function globToken(glob: string, index: number): [string, number] {
  const char = glob.charAt(index);
  if (char === "?") return ["[^/]", index];
  if (char !== "*") return [escapeRegExp(char), index];
  if (glob.charAt(index + 1) !== "*") return ["[^/]*", index];
  if (glob.charAt(index + 2) === "/") return ["(?:.*/)?", index + 2];
  return [".*", index + 1];
}

function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/^\.\//, "");
  const pattern = normalized.endsWith("/") ? `${normalized}**` : normalized;
  let source = "";
  let index = 0;
  while (index < pattern.length) {
    const [piece, last] = globToken(pattern, index);
    source += piece;
    index = last + 1;
  }
  return new RegExp(`^${source}$`);
}

/** `allowed` holds exact paths and globs (`*`, `**`, `?`; a trailing `/` allows a whole directory). */
export function assertDiffScope(changed: readonly string[], allowed: readonly string[]): DiffScopeResult {
  const matchers = allowed.map(globToRegExp);
  const outside = changed.filter((file) => {
    const normalized = file.replace(/^\.\//, "");
    if (isSetupArtifact(normalized)) return false;
    return !matchers.some((matcher) => matcher.test(normalized));
  });
  return { ok: outside.length === 0, outside };
}

// --------------------------------------------------------------- remote

export async function findRemoteBranch(repo: string, branch: string): Promise<string | undefined> {
  const ref = `refs/heads/${branch}`;
  const out = await git(repo, ["ls-remote", "--heads", REMOTE, ref]);
  for (const line of out.split("\n")) {
    const [sha, name] = line.trim().split(/\s+/);
    if (sha && name === ref) return sha;
  }
  return undefined;
}

/**
 * Pushes `branch` to origin. Our own `proofshift/*` branches are overwritten with a lease pinned to
 * the remote value just observed; any other branch gets a plain (never forced) push.
 */
export async function pushBranch(worktree: string, branch: string): Promise<void> {
  const refspec = `refs/heads/${branch}:refs/heads/${branch}`;
  if (!branch.startsWith(BRANCH_PREFIX)) {
    await git(worktree, ["push", REMOTE, refspec]);
    return;
  }
  const remoteSha = (await findRemoteBranch(worktree, branch)) ?? "";
  await git(worktree, ["push", `--force-with-lease=refs/heads/${branch}:${remoteSha}`, REMOTE, refspec]);
}

// ---------------------------------------------------------- moved base

/** Where the base branch is now, and where the branch in `worktree` forked from it. */
export interface BaseStatus {
  /** The tip of `origin/<baseBranch>` after a fetch. */
  tip: string;
  /** The merge-base of the worktree's HEAD and that tip. */
  mergeBase: string;
}

/** Fetches `origin/<baseBranch>`, then compares its tip with the merge-base of the worktree's HEAD. */
export async function baseStatus(worktree: string, baseBranch: string): Promise<BaseStatus> {
  await git(worktree, ["fetch", REMOTE, baseBranch]);
  const ref = `${REMOTE}/${baseBranch}`;
  const tip = (await git(worktree, ["rev-parse", "--verify", ref])).trim();
  const mergeBase = (await git(worktree, ["merge-base", "HEAD", ref])).trim();
  return { tip, mergeBase };
}

/** Fetches `origin/<baseBranch>` into the clone and returns its tip. No worktree needed. */
export async function fetchBaseTip(repo: string, baseBranch: string): Promise<string> {
  await git(repo, ["fetch", REMOTE, baseBranch]);
  return (await git(repo, ["rev-parse", "--verify", `${REMOTE}/${baseBranch}`])).trim();
}

/** Is `filePath` in the tree of commit `ref`? */
export function fileExistsAt(repo: string, ref: string, filePath: string): Promise<boolean> {
  return gitSucceeds(repo, ["cat-file", "-e", `${ref}:${filePath}`]);
}

export type RebaseOutcome = "clean" | "conflict";

/**
 * Rebases the worktree's branch onto `onto`. A conflict aborts the rebase (the branch is left as it was)
 * and answers "conflict"; any other failure aborts too, and is thrown.
 */
export async function rebaseOnto(worktree: string, onto: string): Promise<RebaseOutcome> {
  try {
    await git(worktree, ["rebase", onto]);
    return "clean";
  } catch (error) {
    const conflicted = (await git(worktree, ["diff", "--name-only", "--diff-filter=U"]).catch(() => "")).trim() !== "";
    await gitSucceeds(worktree, ["rebase", "--abort"]);
    if (conflicted) return "conflict";
    throw error;
  }
}

// ------------------------------------------------------------------- gh

const PrListSchema = z.array(
  z.object({
    number: z.number(),
    headRefOid: z.string(),
    state: z.string(),
    url: z.string(),
  }),
);
const PrStateSchema = z.object({ state: z.string() });

const PR_FIELDS = "number,headRefOid,state,url";

async function listPrs(
  repoSlug: string,
  branch: string,
  state: "open" | "all",
  run: Runner,
): Promise<PrInfo[]> {
  const { stdout } = await run("gh", [
    "pr", "list", "--repo", repoSlug, "--head", branch, "--state", state, "--json", PR_FIELDS,
  ]);
  return PrListSchema.parse(JSON.parse(stdout || "[]"));
}

function preferenceRank(pr: PrInfo): number {
  if (pr.state === "OPEN") return 0;
  return pr.state === "MERGED" ? 1 : 2;
}

export async function findOpenPr(
  repoSlug: string,
  branch: string,
  run: Runner = defaultRunner,
): Promise<PrInfo | undefined> {
  const prs = await listPrs(repoSlug, branch, "open", run);
  return prs.find((pr) => pr.state === "OPEN") ?? prs[0];
}

/** Any PR (open, merged or closed) whose head is `branch`; open first, then merged, then newest. */
export async function findPrByHead(
  repoSlug: string,
  branch: string,
  run: Runner = defaultRunner,
): Promise<PrInfo | undefined> {
  const prs = await listPrs(repoSlug, branch, "all", run);
  const sorted = [...prs].sort((a, b) => preferenceRank(a) - preferenceRank(b) || b.number - a.number);
  return sorted[0];
}

/** Returns the existing PR for the branch if there is one; creates it only otherwise. */
export async function createPr(
  repoSlug: string,
  input: CreatePrInput,
  run: Runner = defaultRunner,
): Promise<PrInfo> {
  const existing = await findPrByHead(repoSlug, input.branch, run);
  if (existing) return existing;
  await run("gh", [
    "pr", "create", "--repo", repoSlug, "--head", input.branch, "--base", input.base,
    "--title", input.title, "--body", input.body,
  ]);
  const created = await findPrByHead(repoSlug, input.branch, run);
  if (!created) throw new Error(`gh pr create succeeded but no PR found for ${input.branch}`);
  return created;
}

/**
 * Closes the open PR whose head is `branch`, with a comment. The branch is kept (no `--delete-branch`).
 * Returns the number it closed, or undefined when no PR for the branch is open.
 */
export async function closeOpenPr(
  repoSlug: string,
  branch: string,
  comment: string,
  run: Runner = defaultRunner,
): Promise<number | undefined> {
  const open = (await listPrs(repoSlug, branch, "open", run)).find((pr) => pr.state === "OPEN");
  if (open === undefined) return undefined;
  await run("gh", ["pr", "close", String(open.number), "--repo", repoSlug, "--comment", comment]);
  return open.number;
}

async function prState(repoSlug: string, number: number, run: Runner): Promise<string> {
  const { stdout } = await run("gh", [
    "pr", "view", String(number), "--repo", repoSlug, "--json", "state",
  ]);
  return PrStateSchema.parse(JSON.parse(stdout)).state;
}

/** What the report needs of a merged PR: the squash commit SonarQube analysed, and how many files it changed. */
export interface MergedPrFacts {
  mergeCommit: string | undefined;
  changedFiles: number | undefined;
}

const MergedPrSchema = z.object({
  mergeCommit: z.object({ oid: z.string() }).nullish(),
  changedFiles: z.number().optional(),
});

export async function getMergedPrFacts(
  repoSlug: string,
  number: number,
  run: Runner = defaultRunner,
): Promise<MergedPrFacts> {
  const { stdout } = await run("gh", [
    "pr", "view", String(number), "--repo", repoSlug, "--json", "mergeCommit,changedFiles",
  ]);
  const parsed = MergedPrSchema.parse(JSON.parse(stdout));
  return { mergeCommit: parsed.mergeCommit?.oid, changedFiles: parsed.changedFiles };
}

export async function mergePr(
  repoSlug: string,
  number: number,
  expectedHeadSha: string,
  run: Runner = defaultRunner,
): Promise<MergeOutcome> {
  if ((await prState(repoSlug, number, run)) === "MERGED") return "already-merged";
  try {
    await run("gh", [
      "pr", "merge", String(number), "--repo", repoSlug, "--squash",
      "--match-head-commit", expectedHeadSha,
    ]);
  } catch (error) {
    // A concurrent or interrupted earlier merge may have landed between the check and the call.
    if ((await prState(repoSlug, number, run)) === "MERGED") return "already-merged";
    throw error;
  }
  return "merged";
}
