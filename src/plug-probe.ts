import { z } from "zod";
import { BRANCH_PREFIX, REMOTE, TRAILER_ATTEMPT, TRAILER_KEY, TRAILER_SONAR_ISSUE, type Runner } from "./git.js";
import { emptySnapshot, type CommitSnapshot, type PrSnapshot, type Snapshot } from "./plug-verdict.js";

export interface ProbeOptions {
  /** The clone that owns the `proofshift/*` branches. */
  repoDir: string;
  /** `owner/name`. */
  repoSlug: string;
  /** Runs `git` and `gh`. */
  run: Runner;
  /** The target's base branch; default `main`. Its trailer commits are part of the snapshot. */
  baseBranch?: string;
}

const MAX_PRS = "500";
const RECORD_END = "\u001e";
const FIELD_END = "\u001f";

const PrListSchema = z.array(z.object({ number: z.number(), headRefName: z.string(), state: z.string() }));

/** An unreadable source counts as empty: before the first run there is no clone, no remote branch, no PR. */
async function orEmpty<T>(read: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await read();
  } catch {
    return empty;
  }
}

function lines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

async function localBranches(options: ProbeOptions): Promise<string[]> {
  const { stdout } = await options.run("git", ["for-each-ref", "--format=%(refname:short)", `refs/heads/${BRANCH_PREFIX}`], {
    cwd: options.repoDir,
  });
  return lines(stdout).sort((a, b) => a.localeCompare(b));
}

async function remoteBranches(options: ProbeOptions): Promise<string[]> {
  const { stdout } = await options.run("git", ["ls-remote", "--heads", REMOTE, `refs/heads/${BRANCH_PREFIX}*`], {
    cwd: options.repoDir,
  });
  return lines(stdout)
    .map((line) => line.split(/\s+/)[1]?.replace(/^refs\/heads\//, ""))
    .filter((name): name is string => name !== undefined)
    .sort((a, b) => a.localeCompare(b));
}

async function pullRequests(options: ProbeOptions): Promise<PrSnapshot[]> {
  const { stdout } = await options.run("gh", [
    "pr", "list", "--repo", options.repoSlug, "--state", "all", "--json", "number,headRefName,state", "--limit", MAX_PRS,
  ]);
  return PrListSchema.parse(JSON.parse(stdout || "[]"))
    .filter((pr) => pr.headRefName.startsWith(BRANCH_PREFIX))
    .map((pr) => ({ number: pr.number, branch: pr.headRefName, state: pr.state }));
}

function parseCommit(record: string, onBase = false): CommitSnapshot | undefined {
  const [sha, message = ""] = record.split(FIELD_END);
  const key = new RegExp(`^${TRAILER_KEY}: (\\S+)\\s*$`, "m").exec(message)?.[1];
  if (sha === undefined || key === undefined) return undefined;
  const attempt = new RegExp(`^${TRAILER_ATTEMPT}: (\\d+)\\s*$`, "m").exec(message)?.[1];
  const sonarIssue = new RegExp(`^${TRAILER_SONAR_ISSUE}: (\\S+)\\s*$`, "m").exec(message)?.[1];
  return {
    sha: sha.trim(),
    key,
    attempt: attempt === undefined ? undefined : Number(attempt),
    subject: message.trim().split("\n")[0] ?? "",
    ...(sonarIssue === undefined ? {} : { sonarIssue }),
    ...(onBase ? { onBase } : {}),
  };
}

function baseRef(options: ProbeOptions): string {
  return `${REMOTE}/${options.baseBranch ?? "main"}`;
}

/**
 * Commits on `proofshift/*` branches (local or pushed) that carry a `ProofShift-Key` trailer and are not
 * reachable from `origin/<base>`: a branch rebased onto the base has the base's history, squash merges included.
 * Without a base ref (no remote yet) nothing is excluded.
 */
async function trailerCommits(options: ProbeOptions): Promise<CommitSnapshot[]> {
  const log = ["log", "--no-merges", `--branches=${BRANCH_PREFIX}*`, `--remotes=${REMOTE}/${BRANCH_PREFIX}*`];
  const format = `--format=%H${FIELD_END}%B${RECORD_END}`;
  const read = (extra: string[]) => options.run("git", [...log, ...extra, format], { cwd: options.repoDir });
  const { stdout } = await read(["--not", baseRef(options)]).catch(() => read([]));
  return parseCommits(stdout, false);
}

function parseCommits(stdout: string, onBase: boolean): CommitSnapshot[] {
  return stdout
    .split(RECORD_END)
    .map((record) => parseCommit(record, onBase))
    .filter((commit): commit is CommitSnapshot => commit !== undefined);
}

/** Trailer commits on `origin/<base>`: a squash merge there carries the trailers of the PR's commit. */
async function baseCommits(options: ProbeOptions): Promise<CommitSnapshot[]> {
  const { stdout } = await options.run(
    "git",
    ["log", "--no-merges", `--grep=^${TRAILER_KEY}: `, baseRef(options), `--format=%H${FIELD_END}%B${RECORD_END}`],
    { cwd: options.repoDir },
  );
  return parseCommits(stdout, true);
}

/** One entry per sha; `onBase` is kept if any source saw the commit on the base branch. */
export function mergeCommitsBySha(commits: readonly CommitSnapshot[]): CommitSnapshot[] {
  const bySha = new Map<string, CommitSnapshot>();
  for (const commit of commits) {
    const seen = bySha.get(commit.sha);
    if (seen === undefined) bySha.set(commit.sha, commit);
    else if (commit.onBase === true && seen.onBase !== true) bySha.set(commit.sha, { ...seen, onBase: true });
  }
  return [...bySha.values()];
}

/** What exists right now: `proofshift/*` branches (local and remote), their PRs, and the trailer commits. */
export async function takeSnapshot(options: ProbeOptions): Promise<Snapshot> {
  const empty = emptySnapshot();
  const base = options.baseBranch ?? "main";
  await orEmpty(() => options.run("git", ["fetch", REMOTE, base], { cwd: options.repoDir }), undefined);
  return {
    localBranches: await orEmpty(() => localBranches(options), empty.localBranches),
    remoteBranches: await orEmpty(() => remoteBranches(options), empty.remoteBranches),
    prs: await orEmpty(() => pullRequests(options), empty.prs),
    commits: mergeCommitsBySha([
      ...(await orEmpty(() => trailerCommits(options), empty.commits)),
      ...(await orEmpty(() => baseCommits(options), empty.commits)),
    ]),
  };
}
