import { TRAILER_KEY } from "./git.js";
import type { GateCondition, SonarIssue } from "./sonar.js";
import type { IssueRecord } from "./state.js";
import type { VerifyItemResult, VerifyOutcome } from "./verify.js";

export const MAX_FEEDBACK_ISSUES = 20;
const MAX_TITLE_CHARS = 100;
const MAX_MESSAGE_CHARS = 60;

export interface TirionNotes {
  summary: string;
  behaviorRisk: string;
}

function location(record: Pick<IssueRecord, "filePath" | "line">): string {
  return record.line > 0 ? `${record.filePath}:${record.line}` : record.filePath;
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

/**
 * Tirion's summary when it gave one; else `fix(<rule>): <first 60 chars of the Sonar message> (<file>:<line>)`.
 */
export function buildPrTitle(record: IssueRecord, notes: TirionNotes | undefined, message?: string): string {
  const summary = notes?.summary.replace(/\s+/g, " ").trim();
  if (summary) {
    const title = `fix(${record.rule}): ${summary}`;
    return title.length > MAX_TITLE_CHARS ? `${title.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : title;
  }
  const subject = (message ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE_CHARS).trimEnd() || "fix issue";
  return `fix(${record.rule}): ${subject} (${location(record)})`;
}

function resultCell(result: VerifyItemResult): string {
  if (result.ok) return "pass";
  return result.reason === undefined ? "FAIL" : `FAIL (${result.reason})`;
}

function defectCell(result: VerifyItemResult): string {
  if (result.head === undefined || result.baseline === undefined) return "";
  return `${result.baseline.count} → ${result.head.count}`;
}

/** A markdown table of the behavior gate: one row per command that ran. */
export function renderBehaviorTable(outcome: VerifyOutcome | undefined): string {
  if (outcome === undefined || outcome.results.length === 0) return "_No behavior checks were run._";
  const rows = outcome.results.map(
    (result) =>
      `| \`${escapeCell(result.cmd)}\` | ${result.mode} | ${resultCell(result)} | ${defectCell(result)} | ${(result.durationMs / 1000).toFixed(1)}s |`,
  );
  const skipped =
    outcome.skipped.length === 0 ? [] : ["", `Skipped (diff does not touch their package): ${outcome.skipped.map((c) => `\`${c}\``).join(", ")}`];
  return [
    "| Command | Mode | Result | Defects (base → head) | Time |",
    "|---|---|---|---|---|",
    ...rows,
    ...skipped,
  ].join("\n");
}

export interface PrBodyInput {
  record: IssueRecord;
  message?: string | undefined;
  notes?: TirionNotes | undefined;
  verify?: VerifyOutcome | undefined;
}

export function buildPrBody(input: PrBodyInput): string {
  const { record, message, notes, verify } = input;
  const sonar = [
    `- Sonar issue: \`${record.sonarIssueKey}\``,
    `- Rule: \`${record.rule}\` (${record.severity})`,
    `- Location: \`${location(record)}\``,
    ...(message === undefined ? [] : [`- Message: ${message}`]),
  ];
  return [
    "## Issue",
    ...sonar,
    "",
    "## Tirion summary",
    notes?.summary || "_Tirion gave no summary._",
    ...(notes?.behaviorRisk ? ["", `Behavior risk (Tirion's own words): ${notes.behaviorRisk}`] : []),
    "",
    "## Behavior gate",
    renderBehaviorTable(verify),
    "",
    "Merged only when the SonarQube PR quality gate passes for this head commit.",
    "",
    `${TRAILER_KEY}: ${record.key}`,
  ].join("\n");
}

function failureLine(result: VerifyItemResult): string[] {
  const head = `### \`${result.cmd}\` (${result.mode}): ${result.reason ?? `exit code ${result.exitCode}`}`;
  const defects =
    result.newDefects && result.newDefects.length > 0
      ? ["New defects compared with the base:", ...result.newDefects.map((line) => `- ${line}`)]
      : [];
  return [head, ...defects, "Last output:", "```", result.outputTail, "```"];
}

/** What to tell Tirion when the behavior gate failed. Only failing commands are listed. */
export function formatVerifyFeedback(outcome: VerifyOutcome): string {
  const failed = outcome.results.filter((result) => !result.ok);
  return [
    "Your previous change failed the local behavior checks. Fix the cause without touching other files.",
    "",
    ...failed.flatMap((result) => [...failureLine(result), ""]),
  ]
    .join("\n")
    .trimEnd();
}

function conditionLine(condition: GateCondition): string {
  const parts = [`- ${condition.metricKey}: ${condition.status}`];
  if (condition.actualValue !== undefined) parts.push(`actual ${condition.actualValue}`);
  if (condition.errorThreshold !== undefined) {
    parts.push(`threshold ${condition.comparator ?? ""} ${condition.errorThreshold}`.replace(/\s+/g, " ").trim());
  }
  return parts.join(", ");
}

/** What to tell Tirion when the SonarQube PR gate failed: failed conditions and the issues on the PR. */
export function formatGateFeedback(conditions: readonly GateCondition[], issues: readonly SonarIssue[]): string {
  const failed = conditions.filter((condition) => condition.status === "ERROR");
  const shown = issues.slice(0, MAX_FEEDBACK_ISSUES);
  const more = issues.length - shown.length;
  return [
    "The SonarQube quality gate failed for your change. Fix the failed conditions without touching other files.",
    "",
    "Failed conditions:",
    ...(failed.length === 0 ? ["- (none reported)"] : failed.map(conditionLine)),
    "",
    "New issues on the pull request:",
    ...(shown.length === 0 ? ["- (none listed)"] : shown.map(issueLine)),
    ...(more > 0 ? [`- … and ${more} more`] : []),
  ].join("\n");
}

function issueLine(issue: SonarIssue): string {
  const where = issue.line === undefined ? issue.filePath : `${issue.filePath}:${issue.line}`;
  return `- ${issue.rule} (${issue.severity}) ${where}: ${issue.message}`;
}

/** The fix prompt, plus the feedback of the failed attempt when there is one. */
export function withFeedback(prompt: string, feedback: string | undefined): string {
  if (feedback === undefined || feedback.trim() === "") return prompt;
  return `${prompt}\n\n---\n${feedback}`;
}
