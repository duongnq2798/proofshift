import { defaultRunner, getMergedPrFacts, type Runner } from "./git.js";
import { buildIssueViews, mergedInLedger, type IssueView } from "./report-issues.js";
import { usableEvents } from "./report-ledger.js";
import { describeError } from "./retry.js";
import { outcomesByIssue } from "./report-outcomes.js";
import { DEFAULT_BASE_BRANCH, resolveBaseGate } from "./report-gate.js";
import { collectMeasures, type TargetMeasures } from "./report-measures.js";
import {
  prFactKey,
  type AnalysisFact,
  type GateConditionFact,
  type GateNowFact,
  type GatePointFact,
  type IssueClosureFact,
  type ReportInput,
  type ReportTarget,
  type SonarFacts,
} from "./report-types.js";

/** The Sonar reads the report makes; `SonarClient` has them all. */
export interface ReportSonar {
  getIssueClosure(issueKey: string): Promise<IssueClosureFact | undefined>;
  listAnalyses(project: string): Promise<AnalysisFact[]>;
  /** The `alert_status` history of a branch. */
  getGateHistory(project: string, branch: string): Promise<GatePointFact[]>;
  /** A branch's quality gate as it is now. */
  getBranchGate(project: string, branch: string): Promise<{ status: string; conditions: readonly (GateConditionFact & { status: string })[] }>;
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

/** One target's base branch gate: its history, and, when it ended the night red, how it stands now. */
async function readBaseGate(
  measured: TargetMeasures,
  target: ReportTarget,
  sonar: ReportSonar,
  facts: SonarFacts,
  warnings: string[],
): Promise<void> {
  const [history, now] = [(facts.gateHistory ??= {}), (facts.gateNow ??= {})];
  const branch = target.baseBranch ?? DEFAULT_BASE_BRANCH;
  await read(history, target.name, `the quality gate history of ${target.sonarProject} (${branch})`, warnings, () =>
    sonar.getGateHistory(target.sonarProject, branch),
  );
  const gate = resolveBaseGate(measured, history[target.name]);
  if (history[target.name] !== undefined) {
    const missing = [gate.before === undefined ? "before" : "", gate.after === undefined && measured.endAt !== undefined ? "after" : ""].filter(Boolean);
    if (missing.length > 0) warnings.push(`no base branch quality gate value for ${target.name} (${missing.join(" and ")}); it will say unknown`);
  }
  if (gate.after !== "ERROR") return;
  await read<GateNowFact>(now, target.name, `the quality gate of ${target.sonarProject} (${branch}) now`, warnings, async () => {
    const live = await sonar.getBranchGate(target.sonarProject, branch);
    return { status: live.status, failing: live.conditions.filter((item) => item.status === "ERROR") };
  });
}

/** Every target the crew measured gets its base branch gate read: Before → after shows it. */
async function readBaseGates(input: ReportInput, sonar: ReportSonar, facts: SonarFacts, warnings: string[]): Promise<void> {
  const reads = collectMeasures(input.events).flatMap((measured) => {
    const target = input.targets.find((item) => item.name === measured.target);
    return target === undefined ? [] : [readBaseGate(measured, target, sonar, facts, warnings)];
  });
  await Promise.all(reads);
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
    readBaseGates(input, sources.sonar, facts, warnings),
  ]);
  return { facts, warnings };
}
