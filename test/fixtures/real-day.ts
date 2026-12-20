import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReportInput } from "../../src/report-types.js";
import type { IssueRecord } from "../../src/state.js";
import type { LedgerEvent } from "../../src/store.js";
import { firstMergeClosesFacts } from "./report-facts.js";

const DIR = path.resolve(import.meta.dirname, "real-day");

/**
 * The first real day (2026-12-20: 3 crew runs, 13 PRs merged, 4 closed), trimmed: the ledger without its
 * `setup`, `step` and `commit` lines, and the checkpoints of the 21 records it names. Nothing was edited.
 */
export const REAL_DAY = "2026-12-20";

export function realLedger(): LedgerEvent[] {
  return readFileSync(path.join(DIR, "ledger.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as LedgerEvent);
}

export function realRecords(): IssueRecord[] {
  return JSON.parse(readFileSync(path.join(DIR, "records.json"), "utf8")) as IssueRecord[];
}

/** The input of the report, with the same targets as `proofshift.yml` and the +07:00 clock the crew ran in. */
export function realDay(): ReportInput {
  const input: ReportInput = {
    date: REAL_DAY,
    events: realLedger(),
    records: realRecords(),
    targets: [
      { name: "proofshift", repo: "duongnq2798/proofshift", sonarProject: "duongnq2798_proofshift" },
      { name: "timber", repo: "duongnq2798/timber-nightshift-target", sonarProject: "duongnq2798_timber-nightshift-target" },
    ],
    offsetMinutes: 420,
  };
  return { ...input, facts: firstMergeClosesFacts(input) };
}
