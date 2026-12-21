import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { stringify } from "yaml";
import type { CrewOverrides, CrewSonar } from "./crew-wiring.js";
import type { Runner } from "./git.js";
import type { PullRequestAnalysis, PullRequestGate, SonarIssue, SonarRule } from "./sonar.js";
import { createFakeTriageProvider } from "./triage.js";

const execFileAsync = promisify(execFile);

export const FIXTURE_TARGET = "fixture";
export const FIXTURE_REPO_SLUG = "fixture/sort-demo";
export const FIXTURE_SONAR_PROJECT = "fixture_sort-demo";
export const DEFAULT_TIRION_DELAY_MS = 4000;
export const DEFAULT_ANALYSIS_DELAY_MS = 3000;
const FAKE_TIRION_SCRIPT = fileURLToPath(new URL("../scripts/fake-tirion.mjs", import.meta.url));
const RULE_KEY = "typescript:S2871";
const ISSUE_LINE = 3;

// ---------------------------------------------------------- fake GitHub

export interface FakePr {
  number: number;
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  url: string;
  title: string;
  createdAt: string;
}

interface PrStore {
  nextNumber: number;
  prs: FakePr[];
}

interface ParsedArgs {
  positional: string[];
  flags: Map<string, string>;
}

function parseFlags(args: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = { positional: [], flags: new Map() };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    const next = args[index + 1];
    if (!arg.startsWith("--")) {
      parsed.positional.push(arg);
    } else if (next !== undefined && !next.startsWith("--")) {
      parsed.flags.set(arg.slice(2), next);
      index++;
    } else {
      parsed.flags.set(arg.slice(2), "true");
    }
  }
  return parsed;
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

/**
 * A stand-in for `gh pr list|create|view|merge|close`. The PRs are kept in a JSON file, not in the memory of the
 * crew process, so they outlive a SIGKILL the way real PRs outlive it. The head of an open PR follows its
 * branch in the "remote" (a bare repo), like GitHub does.
 */
export class FakeGitHub {
  constructor(
    readonly file: string,
    private readonly originDir: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  readonly run: Runner = async (file, args) => {
    if (file !== "gh") throw new Error(`fake GitHub only answers gh, not ${file}`);
    const [group, action, ...rest] = args;
    if (group !== "pr") throw new Error(`fake GitHub: unsupported command gh ${args.join(" ")}`);
    const parsed = parseFlags(rest);
    switch (action) {
      case "list":
        return this.out(await this.list(parsed));
      case "create":
        return this.out(await this.create(parsed));
      case "view":
        return this.out(await this.view(parsed));
      case "merge":
        return this.out(await this.merge(parsed));
      case "close":
        return this.out(await this.close(parsed));
      default:
        throw new Error(`fake GitHub: unsupported command gh pr ${action ?? ""}`);
    }
  };

  /** The PRs as they are now. Open PRs show the current head of their branch. */
  async read(): Promise<FakePr[]> {
    const store = await this.load();
    const prs: FakePr[] = [];
    for (const pr of store.prs) {
      prs.push(pr.state === "OPEN" ? { ...pr, headRefOid: await this.remoteHead(pr.headRefName, pr.headRefOid) } : pr);
    }
    return prs;
  }

  private out(value: unknown): { stdout: string; stderr: string } {
    return { stdout: JSON.stringify(value), stderr: "" };
  }

  private async load(): Promise<PrStore> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as PrStore;
    } catch (error) {
      if (isNotFound(error)) return { nextNumber: 1, prs: [] };
      throw error;
    }
  }

  private async save(store: PrStore): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, `${JSON.stringify(store, null, 2)}\n`, "utf8");
    await rename(tmp, this.file);
  }

  /** The tip of the base branch on the remote: what a real SonarQube would have analysed once it caught up. */
  baseTip(branch = "main"): Promise<string> {
    return this.remoteHead(branch);
  }

  private async remoteHead(branch: string, fallback?: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync("git", ["--git-dir", this.originDir, "rev-parse", "--verify", `refs/heads/${branch}`]);
      return stdout.trim();
    } catch (error) {
      if (fallback !== undefined) return fallback;
      throw new Error(`fake GitHub: branch ${branch} is not on the remote`, { cause: error });
    }
  }

  private async list(parsed: ParsedArgs): Promise<FakePr[]> {
    const head = parsed.flags.get("head");
    const state = (parsed.flags.get("state") ?? "open").toUpperCase();
    return (await this.read()).filter(
      (pr) => (head === undefined || pr.headRefName === head) && (state === "ALL" || pr.state === state),
    );
  }

  private async create(parsed: ParsedArgs): Promise<string> {
    const head = parsed.flags.get("head");
    if (head === undefined) throw new Error("fake GitHub: gh pr create needs --head");
    const store = await this.load();
    if (store.prs.some((pr) => pr.state === "OPEN" && pr.headRefName === head)) {
      throw new Error(`a pull request for branch "${head}" already exists`);
    }
    const number = store.nextNumber;
    const pr: FakePr = {
      number,
      headRefName: head,
      headRefOid: await this.remoteHead(head),
      baseRefName: parsed.flags.get("base") ?? "main",
      state: "OPEN",
      url: `https://github.invalid/${FIXTURE_REPO_SLUG}/pull/${number}`,
      title: parsed.flags.get("title") ?? "",
      createdAt: this.now().toISOString(),
    };
    await this.save({ nextNumber: number + 1, prs: [...store.prs, pr] });
    return pr.url;
  }

  private async find(parsed: ParsedArgs): Promise<FakePr> {
    const number = Number(parsed.positional[0]);
    const found = (await this.read()).find((pr) => pr.number === number);
    if (found === undefined) throw new Error(`no pull request found for #${parsed.positional[0] ?? ""}`);
    return found;
  }

  private async view(parsed: ParsedArgs): Promise<{ state: string }> {
    return { state: (await this.find(parsed)).state };
  }

  /** `gh pr close <n> --comment ...`: the PR becomes CLOSED; its branch stays on the remote. */
  private async close(parsed: ParsedArgs): Promise<string> {
    const pr = await this.find(parsed);
    if (pr.state !== "OPEN") throw new Error(`Pull request #${pr.number} is already ${pr.state}`);
    const store = await this.load();
    await this.save({ ...store, prs: store.prs.map((item) => (item.number === pr.number ? { ...pr, state: "CLOSED" } : item)) });
    return `closed #${pr.number}`;
  }

  private async merge(parsed: ParsedArgs): Promise<string> {
    const pr = await this.find(parsed);
    const expected = parsed.flags.get("match-head-commit");
    if (pr.state !== "OPEN") throw new Error(`Pull request #${pr.number} is not open (${pr.state})`);
    if (expected !== undefined && expected !== pr.headRefOid) throw new Error("head branch was modified (--match-head-commit)");
    const store = await this.load();
    await this.save({ ...store, prs: store.prs.map((item) => (item.number === pr.number ? { ...pr, state: "MERGED" } : item)) });
    return `merged #${pr.number}`;
  }
}

// ----------------------------------------------------------- fake Sonar

/** Answers like SonarQube: the fixture's issues, and a passing gate `analysisDelayMs` after a PR is opened. */
export class FakeSonar implements CrewSonar {
  constructor(
    private readonly issues: readonly SonarIssue[],
    private readonly github: Pick<FakeGitHub, "read" | "baseTip">,
    private readonly analysisDelayMs: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  searchIssues(_project: string, query: { pullRequest?: number }): Promise<SonarIssue[]> {
    return Promise.resolve(query.pullRequest === undefined ? [...this.issues] : []);
  }

  /** The fixture's SonarQube is never behind: it has analysed the tip of main. */
  getLatestAnalysisRevision(): Promise<string | undefined> {
    return this.github.baseTip();
  }

  /** The fixture's project measures: every open issue counts as one code smell. */
  getMeasures(_component: string, metrics: readonly string[]): Promise<Record<string, string>> {
    const values: Record<string, string> = { ncloc: "120", code_smells: String(this.issues.length) };
    return Promise.resolve(Object.fromEntries(metrics.flatMap((metric) => (metric in values ? [[metric, values[metric]]] : []))));
  }

  /** The fixture's base branch gate is green. */
  getBranchGate(): Promise<PullRequestGate> {
    return Promise.resolve({ status: "OK", conditions: [] });
  }

  showRule(ruleKey: string): Promise<SonarRule> {
    return Promise.resolve({
      key: ruleKey,
      name: "Array-sorting functions should use a compare function",
      htmlDesc: "<p>Without a compare function, <code>sort()</code> orders numbers as text.</p>",
    });
  }

  async getPullRequestAnalysis(_project: string, prNumber: number): Promise<PullRequestAnalysis | undefined> {
    const pr = (await this.github.read()).find((item) => item.number === prNumber);
    if (pr === undefined) return undefined;
    const analysedAt = Date.parse(pr.createdAt) + this.analysisDelayMs;
    if (this.now().getTime() < analysedAt) return undefined;
    return { gateStatus: "OK", commitSha: pr.headRefOid, analysisDate: new Date(analysedAt).toISOString() };
  }

  async getPullRequestGate(project: string, prNumber: number): Promise<PullRequestGate> {
    const analysis = await this.getPullRequestAnalysis(project, prNumber);
    return { status: analysis === undefined ? "NONE" : analysis.gateStatus, conditions: [] };
  }
}

// -------------------------------------------------------------- fixture

export interface FixturePaths {
  dir: string;
  originDir: string;
  repoDir: string;
  configFile: string;
  metaFile: string;
  githubFile: string;
  tirionBin: string;
}

export function fixturePaths(dir: string): FixturePaths {
  return {
    dir,
    originDir: path.join(dir, "origin.git"),
    repoDir: path.join(dir, "repo"),
    configFile: path.join(dir, "proofshift.yml"),
    metaFile: path.join(dir, "fixture.json"),
    githubFile: path.join(dir, "fake-github.json"),
    tirionBin: path.join(dir, "bin", "tirion"),
  };
}

export interface FixtureOptions {
  dir: string;
  /** How many `sort()` issues the throwaway repo has. */
  issues: number;
  tirionDelayMs?: number;
  analysisDelayMs?: number;
}

interface FixtureMeta {
  issues: SonarIssue[];
  analysisDelayMs: number;
}

async function git(cwd: string, args: readonly string[]): Promise<void> {
  await execFileAsync("git", [...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
}

function sourceFile(index: number): string {
  return [
    "/** Sorts numbers from smallest to largest. */",
    `export function sortNumbers${index}(values: number[]): number[] {`,
    "  return [...values].sort();",
    "}",
    "",
  ].join("\n");
}

function testFile(index: number): string {
  return [
    'import assert from "node:assert/strict";',
    'import { test } from "node:test";',
    `import { sortNumbers${index} } from "../src/sort-${index}.ts";`,
    "",
    `test("sortNumbers${index} sorts a short list", () => {`,
    `  assert.deepEqual(sortNumbers${index}([3, 1, 2]), [1, 2, 3]);`,
    "});",
    "",
  ].join("\n");
}

function issueFor(index: number): SonarIssue {
  const filePath = `src/sort-${index}.ts`;
  return {
    key: `FIXTURE-${index}`,
    rule: RULE_KEY,
    severity: "CRITICAL",
    type: "CODE_SMELL",
    component: `${FIXTURE_SONAR_PROJECT}:${filePath}`,
    filePath,
    line: ISSUE_LINE,
    message: "Provide a compare function to avoid sorting elements alphabetically.",
    status: "OPEN",
  };
}

async function writeRepoFiles(repoDir: string, count: number): Promise<void> {
  await mkdir(path.join(repoDir, "src"), { recursive: true });
  await mkdir(path.join(repoDir, "test"), { recursive: true });
  const pkg = { name: "sort-demo", private: true, type: "module", scripts: { test: 'node --test "test/*.test.ts"' } };
  await writeFile(path.join(repoDir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  for (let index = 1; index <= count; index++) {
    await writeFile(path.join(repoDir, "src", `sort-${index}.ts`), sourceFile(index));
    await writeFile(path.join(repoDir, "test", `sort-${index}.test.ts`), testFile(index));
  }
}

async function initRepos(paths: FixturePaths): Promise<void> {
  await mkdir(paths.dir, { recursive: true });
  await git(paths.dir, ["init", "--bare", "--initial-branch=main", paths.originDir]);
  await mkdir(paths.repoDir, { recursive: true });
  await git(paths.repoDir, ["init", "--initial-branch=main"]);
  for (const [name, value] of [["user.name", "ProofShift fixture"], ["user.email", "fixture@proofshift.invalid"], ["commit.gpgsign", "false"]]) {
    await git(paths.repoDir, ["config", name ?? "", value ?? ""]);
  }
  await git(paths.repoDir, ["remote", "add", "origin", paths.originDir]);
}

async function commitAndPush(paths: FixturePaths): Promise<void> {
  await git(paths.repoDir, ["add", "-A"]);
  await git(paths.repoDir, ["commit", "-m", "fixture: sort-demo with deliberate sort() issues"]);
  await git(paths.repoDir, ["push", "-u", "origin", "main"]);
  await git(paths.repoDir, ["fetch", "origin"]);
}

function fixtureConfig(): string {
  return stringify({
    budget_usd: 8,
    max_retries_per_issue: 2,
    pacing: { sonar_poll_seconds: 1, sonar_timeout_minutes: 5 },
    targets: [
      {
        name: FIXTURE_TARGET,
        repo: FIXTURE_REPO_SLUG,
        sonar_project: FIXTURE_SONAR_PROJECT,
        base_branch: "main",
        workdir: "repo",
        verify_cpu: ["npm test"],
        issue_filter: { types: ["CODE_SMELL"], max_severity: "CRITICAL" },
      },
    ],
  });
}

async function writeFakeTirion(paths: FixturePaths, delayMs: number): Promise<void> {
  await mkdir(path.dirname(paths.tirionBin), { recursive: true });
  const script = `#!/bin/sh\nPS_FAKE_TIRION_DELAY_MS=${delayMs} exec "${process.execPath}" "${FAKE_TIRION_SCRIPT}" "$@"\n`;
  await writeFile(paths.tirionBin, script);
  await chmod(paths.tirionBin, 0o755);
}

/** Builds the throwaway world: a bare "remote", a clone with `issues` deliberate `sort()` issues, config, fake Tirion. */
export async function createFixture(options: FixtureOptions): Promise<FixturePaths> {
  const paths = fixturePaths(options.dir);
  await initRepos(paths);
  await writeRepoFiles(paths.repoDir, options.issues);
  await commitAndPush(paths);
  await writeFile(paths.configFile, fixtureConfig());
  const meta: FixtureMeta = {
    issues: Array.from({ length: options.issues }, (_, index) => issueFor(index + 1)),
    analysisDelayMs: options.analysisDelayMs ?? DEFAULT_ANALYSIS_DELAY_MS,
  };
  await writeFile(paths.metaFile, `${JSON.stringify(meta, null, 2)}\n`);
  await writeFakeTirion(paths, options.tirionDelayMs ?? DEFAULT_TIRION_DELAY_MS);
  return paths;
}

/** The fakes the fixture's crew process runs against (`scripts/fixture-crew.ts` hands them to `crewCommand`). */
export async function loadFixtureOverrides(dir: string): Promise<CrewOverrides> {
  const paths = fixturePaths(dir);
  const meta = JSON.parse(await readFile(paths.metaFile, "utf8")) as FixtureMeta;
  const github = new FakeGitHub(paths.githubFile, paths.originDir);
  return {
    sonar: new FakeSonar(meta.issues, github, meta.analysisDelayMs),
    gh: github.run,
    tirionCommand: paths.tirionBin,
    triage: createFakeTriageProvider(),
  };
}
