import { formatDuration, formatLocalIso } from "./crew-log.js";
import type { KillState, Snapshot, Verdict } from "./plug-verdict.js";

export const FIXTURE_NOTICE =
  "**Fixture mode uses fakes:** a local throwaway git repo, a fake SonarQube, a fake GitHub (a PR store kept in a file, so it survives the kill) " +
  "and a fake Tirion script that edits the file after a delay. It shows the crash and resume logic itself, not the integrations.";

export interface ReportInfo {
  fixture: boolean;
  target: string;
  issues: number;
  /** The triage mode both crew launches used (`model` or `rules`). */
  triage: string;
  at: KillState;
  seed: number;
  seedGiven: boolean;
  flightKey: string;
  command: string;
  startedAt: Date;
  killedAt: Date;
  restartedAt: Date;
  finishedAt: Date;
  timedOut: boolean;
  killSnapshot: Snapshot;
  finalSnapshot: Snapshot;
  verdict: Verdict;
}

function cell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ];
}

function list(items: readonly string[]): string {
  return items.length === 0 ? "none" : items.join(", ");
}

function snapshotRow(label: string, snapshot: Snapshot): string[] {
  const keys = [...new Set(snapshot.commits.map((commit) => commit.key))];
  return [
    label,
    list(snapshot.localBranches),
    list(snapshot.remoteBranches),
    list(snapshot.prs.map((pr) => `#${pr.number} ${pr.state}`)),
    list(keys),
  ];
}

function timeline(info: ReportInfo): string[] {
  const at = (date: Date): string => formatLocalIso(date);
  const rows: string[][] = [
    ["start", at(info.startedAt), `\`${info.command}\``],
    ["kill (SIGKILL to the process group)", at(info.killedAt), `${info.flightKey} was ${info.verdict.stateAtKill[info.flightKey] ?? "?"} (asked for ${info.at})`],
    ["restart", at(info.restartedAt), `${formatDuration(info.restartedAt.getTime() - info.killedAt.getTime())} after the kill`],
    ...info.verdict.reconciles.map((note) => ["reconcile", at(new Date(note.ts)), `${note.key}: ${note.decision}`]),
    ["end", at(info.finishedAt), info.timedOut ? "the 45 minute limit passed" : `${formatDuration(info.finishedAt.getTime() - info.startedAt.getTime())} in total`],
  ];
  return table(["event", "time", "detail"], rows);
}

/** The Markdown report: `runs/<date>/plug-test-<time>.md`, or `docs/evidence/plug-test-fixture-<date>-<time>.md` in fixture mode. */
export function renderReport(info: ReportInfo): string {
  const { verdict } = info;
  const seed = info.seedGiven ? `${info.seed}` : `${info.seed} (random; pass --seed ${info.seed} to repeat)`;
  return [
    `# ProofShift pull-the-plug test: ${verdict.pass ? "PASS" : "FAIL"}`,
    "",
    ...(info.fixture ? [FIXTURE_NOTICE, ""] : []),
    `- target: ${info.target}`,
    `- issues to finish: ${info.issues}`,
    `- triage: ${info.triage}`,
    `- kill when an issue enters: ${info.at} (seed ${seed})`,
    `- issue in flight: ${info.flightKey}`,
    "",
    "## Timeline",
    "",
    ...timeline(info),
    "",
    "## What existed",
    "",
    ...table(["moment", "local branches", "remote branches", "PRs", "ProofShift-Key commits"], [
      snapshotRow("at the kill", info.killSnapshot),
      snapshotRow("at the end", info.finalSnapshot),
    ]),
    "",
    "## Verdict",
    "",
    ...table(
      ["check", "result", "evidence"],
      verdict.checks.map((check) => [check.name, check.ok ? "PASS" : "FAIL", check.details.join("; ")]),
    ),
    "",
    `**${verdict.pass ? "PASS" : "FAIL"}**`,
    "",
  ].join("\n");
}
