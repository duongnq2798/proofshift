import { buildIssueViews } from "../../src/report-issues.js";
import { prFactKey, type ReportInput, type SonarFacts } from "../../src/report-types.js";

const ANALYSIS_DELAY_MS = 20_000;

export const sha = (pr: number): string => `${String(pr).padStart(2, "0")}`.repeat(20);

/**
 * What a well-behaved SonarQube says about a night: every merge was analysed 20 seconds after it merged,
 * and the first merge of each Sonar issue closed it. Later merges of the same issue are redundant.
 */
export function firstMergeClosesFacts(input: ReportInput): SonarFacts {
  const facts: SonarFacts = { issues: {}, analyses: {}, prs: {} };
  const merges = buildIssueViews(input.records, input.events)
    .flatMap((view) => {
      const at = view.events.findLast((event) => event.kind === "transition" && event.to === "MERGED")?.ts;
      return view.record === undefined || view.prNumber === undefined || at === undefined ? [] : [{ view, at: Date.parse(at) }];
    })
    .sort((a, b) => a.at - b.at);
  for (const { view, at } of merges) {
    const record = view.record!;
    const analysedAt = new Date(at + ANALYSIS_DELAY_MS).toISOString();
    const project = input.targets.find((target) => target.name === record.target)?.sonarProject ?? "unknown";
    facts.analyses[project] = [{ date: analysedAt, revision: sha(view.prNumber!) }, ...(facts.analyses[project] ?? [])];
    facts.prs[prFactKey(record.target, view.prNumber!)] = { mergeCommit: sha(view.prNumber!), changedFiles: 1 };
    facts.issues[record.sonarIssueKey] ??= { status: "CLOSED", resolution: "FIXED", closeDate: new Date(at + ANALYSIS_DELAY_MS + 1000).toISOString() };
  }
  return facts;
}
