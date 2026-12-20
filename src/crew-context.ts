import { access } from "node:fs/promises";
import path from "node:path";
import type { TargetConfig } from "./config.js";
import type { ScoutSonar } from "./scout.js";
import type { SonarIssue, SonarRule } from "./sonar.js";
import type { IssueRecord } from "./state.js";
import type { FixContext } from "./workflow.js";

async function pathExists(target: string): Promise<boolean> {
  return access(target).then(
    () => true,
    () => false,
  );
}

/** The nearest directory at or above the file that holds a `package.json` (`.` for the repo root). */
export async function findPackageDir(
  root: string,
  filePath: string,
  exists: (target: string) => Promise<boolean> = pathExists,
): Promise<string> {
  let dir = path.posix.dirname(filePath.replaceAll("\\", "/"));
  while (dir !== "." && dir !== "/") {
    if (await exists(path.join(root, dir, "package.json"))) return dir;
    dir = path.posix.dirname(dir);
  }
  return ".";
}

const TEST_PATTERNS = ["**/*.test.*", "**/*.spec.*", "**/test/**", "**/tests/**", "**/__tests__/**"];

/** What the fixer may change: the file with the issue, and the test files of its package. */
export function allowedPathsFor(filePath: string, pkg: string): string[] {
  const prefix = pkg === "." ? "" : `${pkg}/`;
  return [filePath, ...TEST_PATTERNS.map((pattern) => `${prefix}${pattern}`)];
}

/** SonarCloud project keys look like `<organization>_<repository>`. */
export function organizationOf(sonarProject: string): string {
  const cut = sonarProject.indexOf("_");
  return cut === -1 ? sonarProject : sonarProject.slice(0, cut);
}

export interface IssueSource extends ScoutSonar {
  showRule(ruleKey: string, organization: string): Promise<SonarRule>;
}

/** Remembers the issues Scout saw; asks Sonar again when a record outlives the process. */
export class IssueDirectory {
  private readonly byKey = new Map<string, SonarIssue>();

  constructor(
    private readonly target: TargetConfig,
    private readonly sonar: ScoutSonar,
  ) {}

  remember(issues: readonly SonarIssue[]): void {
    for (const issue of issues) this.byKey.set(issue.key, issue);
  }

  async find(record: Pick<IssueRecord, "sonarIssueKey" | "target">): Promise<SonarIssue> {
    const known = this.byKey.get(record.sonarIssueKey);
    if (known !== undefined) return known;
    const { types, max_severity: maxSeverity } = this.target.issue_filter;
    this.remember(await this.sonar.searchIssues(this.target.sonar_project, { types, maxSeverity }));
    const found = this.byKey.get(record.sonarIssueKey);
    if (found === undefined) throw new Error(`Sonar no longer lists issue ${record.sonarIssueKey}`);
    return found;
  }
}

export interface FixContextOptions {
  target: TargetConfig;
  directory: IssueDirectory;
  sonar: Pick<IssueSource, "showRule">;
  /** Where the package lookup starts: the issue's worktree if it exists, else the clone. */
  rootFor(record: IssueRecord): Promise<string>;
  exists?: (target: string) => Promise<boolean>;
}

/** Builds what the fix prompt and the diff-scope check need for one record. */
export function createFixContextLoader(options: FixContextOptions): (record: IssueRecord) => Promise<FixContext> {
  return async (record) => {
    const issue = await options.directory.find(record);
    const rule = await options.sonar.showRule(issue.rule, organizationOf(options.target.sonar_project));
    const pkg = await findPackageDir(await options.rootFor(record), issue.filePath, options.exists);
    const fixerTest = options.target.fixer_test;
    return {
      issue,
      rule,
      target: { pkg, ...(fixerTest === undefined ? {} : { fixerTest }) },
      allowedPaths: allowedPathsFor(issue.filePath, pkg),
    };
  };
}
