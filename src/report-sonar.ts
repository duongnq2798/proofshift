import { defaultRunner, getMergedPrFacts, type Runner } from "./git.js";
import { buildIssueViews, mergedInLedger, type IssueView } from "./report-issues.js";
import { usableEvents } from "./report-ledger.js";
import { describeError } from "./retry.js";
import { outcomesByIssue } from "./report-outcomes.js";
import { prFactKey, type AnalysisFact, type IssueClosureFact, type ReportInput, type SonarFacts } from "./report-types.js";

/** The two Sonar reads the report makes; `SonarClient` has both. */
export interface ReportSonar {
  getIssueClosure(issueKey: string): Promise<IssueClosureFact | undefined>;
  listAnalyses(project: string): Promise<AnalysisFact[]>;
}

export interface FactSources {
  sonar: ReportSonar;
  /** Runs `gh`; faked in tests. */
  run?: Runner;
}

interface Wanted {
  issues: Set<string>;
  projects: Set<string>;
  prs: Map<string, { repo: string; number: number }>;
}

function mergedGroups(input: ReportInput): IssueView[][] {
  const views = buildIssueViews(input.records, usableEvents(input.events));
  return outcomesByIssue(views)
    .map((item) => (item.fix === undefined ? [] : [item.fix, ...item.duplicates]))
    .filter((merges) => merges.some(mergedInLedger));
}

/** Everything to ask for: the issues merged on the report's date, and every merge of each (an earlier one may be the closer). */
function wanted(input: ReportInput): Wanted {
  const result: Wanted = { issues: new Set(), projects: new Set(), prs: new Map() };
  for (const view of mergedGroups(input).flat()) {
    const target = input.targets.find((item) => item.name === view.record?.target);
    if (view.record === undefined || target === undefined) continue;
    result.issues.add(view.record.sonarIssueKey);
    result.projects.add(target.sonarProject);
    if (view.prNumber !== undefined) result.prs.set(prFactKey(target.name, view.prNumber), { repo: target.repo, number: view.prNumber });
  }
  return result;
}

/** Reads into `store[key]`; a failed read leaves it unset (the report says `unknown`) and adds a warning. */
async function read<T>(store: Record<string, T | undefined>, key: string, what: string, warnings: string[], fn: () => Promise<T | undefined>): Promise<void> {
  try {
    store[key] = await fn();
  } catch (error) {
    warnings.push(`could not read ${what}: ${describeError(error)}; its result will say unknown`);
  }
}

/**
 * Asks SonarQube for each merged issue (`status`, `resolution`, `closeDate`) and each project's analyses, and GitHub for
 * each merge commit and diff size. Whatever cannot be read stays unset.
 */
export async function collectSonarFacts(input: ReportInput, sources: FactSources): Promise<{ facts: SonarFacts; warnings: string[] }> {
  const { issues, projects, prs } = wanted(input);
  const facts: SonarFacts = { issues: {}, analyses: {}, prs: {} };
  const warnings: string[] = [];
  const run = sources.run ?? defaultRunner;
  await Promise.all([
    ...[...issues].map((key) => read(facts.issues, key, `Sonar issue ${key}`, warnings, () => sources.sonar.getIssueClosure(key))),
    ...[...projects].map((project) => read(facts.analyses, project, `the analyses of ${project}`, warnings, () => sources.sonar.listAnalyses(project))),
    ...[...prs].map(([key, pr]) => read(facts.prs, key, `PR #${pr.number} of ${pr.repo}`, warnings, () => getMergedPrFacts(pr.repo, pr.number, run))),
  ]);
  return { facts, warnings };
}
