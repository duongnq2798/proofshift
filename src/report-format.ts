import { DEFAULT_SONAR_URL } from "./sonar.js";
import { formatLocalIso } from "./crew-log.js";
import type { ReportTarget } from "./report-types.js";

const MICROS_PER_USD = 1_000_000;
const CLOCK_LENGTH = "HH:MM".length;

/** `03:12`, in the report's time zone. */
export function formatClock(ms: number, offsetMinutes: number): string {
  return formatLocalIso(new Date(ms), offsetMinutes).slice("YYYY-MM-DDT".length).slice(0, CLOCK_LENGTH);
}

export function formatUsd(micros: number): string {
  if (micros > 0 && micros < MICROS_PER_USD / 100) return "<$0.01";
  return `$${(micros / MICROS_PER_USD).toFixed(2)}`;
}

/** A known amount, with `+ unknown` when some runs have no cost, or just `unknown` when none has. */
export function formatSpend(micros: number, unknownRuns: number): string {
  if (unknownRuns === 0) return formatUsd(micros);
  return micros === 0 ? "unknown" : `${formatUsd(micros)} + unknown`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The first line of a text, cut to `max` characters. */
export function oneLine(text: string, max = 200): string {
  const line = text.split("\n").find((part) => part.trim() !== "")?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function stripTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "/") end--;
  return text.slice(0, end);
}

/** Links to the pull requests and the SonarQube pages of the targets. A link is undefined for an unknown target. */
export class ReportLinks {
  private readonly byName = new Map<string, ReportTarget>();
  private readonly sonarUrl: string;

  constructor(targets: readonly ReportTarget[], sonarUrl: string = DEFAULT_SONAR_URL) {
    for (const target of targets) this.byName.set(target.name, target);
    this.sonarUrl = stripTrailingSlashes(sonarUrl);
  }

  pr(target: string, prNumber: number): string | undefined {
    const found = this.byName.get(target);
    return found === undefined ? undefined : `https://github.com/${found.repo}/pull/${prNumber}`;
  }

  sonarIssue(target: string, issueKey: string): string | undefined {
    const found = this.byName.get(target);
    if (found === undefined) return undefined;
    const [id, key] = [encodeURIComponent(found.sonarProject), encodeURIComponent(issueKey)];
    return `${this.sonarUrl}/project/issues?id=${id}&issues=${key}&open=${key}`;
  }

  /** The PR when there is one, else the SonarQube issue. */
  forIssue(target: string, prNumber: number | undefined, issueKey: string | undefined): string | undefined {
    if (prNumber !== undefined) return this.pr(target, prNumber);
    return issueKey === undefined ? undefined : this.sonarIssue(target, issueKey);
  }
}
