import type { IssueRecord } from "./state.js";
import type { LedgerEvent } from "./store.js";

/** What every value prints when the ledger, the checkpoints and Sonar do not hold it. */
export const UNKNOWN = "unknown";

/** A target as far as links go: where its PRs and its SonarQube project live. */
export interface ReportTarget {
  name: string;
  repo: string;
  sonarProject: string;
}

export interface ReportInput {
  /** The night's folder name, `YYYY-MM-DD`. */
  date: string;
  events: readonly LedgerEvent[];
  records: readonly IssueRecord[];
  targets: readonly ReportTarget[];
  /** Minutes east of UTC for the clock times in the report; defaults to UTC. */
  offsetMinutes?: number;
  sonarUrl?: string;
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
