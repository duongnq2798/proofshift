import { SEVERITIES, type Severity, type TargetConfig } from "./config.js";
import type { IssueRecord } from "./state.js";
import { selectItems } from "./verify.js";

/** Position in `priority_rules`; rules that are not listed come after every listed one. */
function priorityRank(record: IssueRecord, target: TargetConfig): number {
  const index = target.issue_filter.priority_rules.indexOf(record.rule);
  return index === -1 ? target.issue_filter.priority_rules.length : index;
}

/** How many `verify_cpu` items the issue's file puts in play (items tied to an untouched package do not run). */
function verifyLoad(record: IssueRecord, target: TargetConfig): number {
  return selectItems(target.verify_cpu, [record.filePath], false).selected.length;
}

/** Lower is milder; a severity Sonar added later sorts last. */
function severityOrder(record: IssueRecord): number {
  const index = SEVERITIES.indexOf(record.severity as Severity);
  return index === -1 ? SEVERITIES.length : index;
}

function compareRecords(target: TargetConfig): (a: IssueRecord, b: IssueRecord) => number {
  return (a, b) =>
    priorityRank(a, target) - priorityRank(b, target) ||
    verifyLoad(a, target) - verifyLoad(b, target) ||
    severityOrder(a) - severityOrder(b) || // MAJOR before CRITICAL
    a.filePath.localeCompare(b.filePath) ||
    a.line - b.line ||
    a.key.localeCompare(b.key);
}

/**
 * Orders the issues Triage sent to the fixer: `priority_rules` first, then the fewest verify items touched,
 * then MAJOR before CRITICAL, then by file, so neighbours in one file run one after another.
 */
export function planIssues(records: readonly IssueRecord[], target: TargetConfig): IssueRecord[] {
  return [...records].sort(compareRecords(target));
}

/** One plan across targets: targets keep the config order, each target's issues are ordered by `planIssues`. */
export function planAll(records: readonly IssueRecord[], targets: readonly TargetConfig[]): IssueRecord[] {
  return targets.flatMap((target) =>
    planIssues(
      records.filter((record) => record.target === target.name),
      target,
    ),
  );
}
