import type { IssueRecord } from "./state.js";
import type { LedgerEvent } from "./store.js";

/** What every value prints when the ledger, the checkpoints and Sonar do not hold it. */
export const UNKNOWN = "unknown";

/** Where a Sonar issue stands (`api/issues/search?issues=<key>`). */
export interface IssueClosureFact {
  status: string;
  resolution?: string | undefined;
  closeDate?: string | undefined;
}

/** One analysis of a project (`api/project_analyses/search`). */
export interface AnalysisFact {
  date: string;
  revision?: string | undefined;
}

/** One value of a base branch's quality gate history (`api/measures/search_history`, metric `alert_status`). */
export interface GatePointFact {
  date: string;
  value: string;
}

/** A failing condition of the base branch's gate as it is now. */
export interface GateConditionFact {
  metricKey: string;
  actualValue?: string | undefined;
  comparator?: string | undefined;
  errorThreshold?: string | undefined;
}

/** The base branch's quality gate as it is now (`api/qualitygates/project_status`). */
export interface GateNowFact {
  status: string;
  /** The conditions that are in error. */
  failing: GateConditionFact[];
}

/** One merged PR: its squash commit, and how many files it changed. */
export interface PrFact {
  mergeCommit?: string | undefined;
  changedFiles?: number | undefined;
}

/**
 * What SonarQube and GitHub said about the merges, read before the report is built. A missing entry means the
 * read failed or was not tried: the report says `unknown` and does not guess.
 */
export interface SonarFacts {
  /** By Sonar issue key. */
  issues: Record<string, IssueClosureFact | undefined>;
  /** By Sonar project key. */
  analyses: Record<string, AnalysisFact[] | undefined>;
  /** By `prFactKey(target, number)`. */
  prs: Record<string, PrFact | undefined>;
  /** The base branch's gate history, by target name. */
  gateHistory?: Record<string, GatePointFact[] | undefined>;
  /** The base branch's gate now, by target name; read only for a target whose gate ended the night red. */
  gateNow?: Record<string, GateNowFact | undefined>;
}

export const prFactKey = (target: string, prNumber: number): string => `${target}#${prNumber}`;

/** A target as far as links go: where its PRs and its SonarQube project live. */
export interface ReportTarget {
  name: string;
  repo: string;
  sonarProject: string;
  /** The branch PRs merge into; `main` when the config does not say. */
  baseBranch?: string;
}

export interface ReportInput {
  /** The night's folder name, `YYYY-MM-DD`. */
  date: string;
  events: readonly LedgerEvent[];
  /** The events of every day's `ledger.jsonl` under `runs/`: when each record was queued. Defaults to `events`. */
  allEvents?: readonly LedgerEvent[];
  records: readonly IssueRecord[];
  targets: readonly ReportTarget[];
  /** Minutes east of UTC for the clock times in the report; defaults to UTC. */
  offsetMinutes?: number;
  sonarUrl?: string;
  /** What SonarQube and GitHub said about the merges; without it every merge's result is `unknown`. */
  facts?: SonarFacts;
  /** A line printed above the headline, e.g. to label a sample. */
  banner?: string;
}

/** Text with an optional link. */
export interface Cell {
  text: string;
  href?: string;
}

export interface Item {
  time?: string;
  cell: Cell;
}

export type Block =
  | { kind: "p"; cell: Cell }
  | { kind: "sub"; title: string }
  | { kind: "table"; head: string[]; rows: Cell[][] }
  | { kind: "list"; items: Item[]; timeline: boolean };

export interface Section {
  title: string;
  blocks: Block[];
}

/** Both outputs are rendered from this one structure, so they cannot disagree. */
export interface ReportDocument {
  date: string;
  banner?: string;
  headline: string;
  sections: Section[];
}
