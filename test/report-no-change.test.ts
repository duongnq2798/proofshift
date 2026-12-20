import { describe, expect, it } from "vitest";
import { buildIssueViews } from "../src/report-issues.js";
import { countOutcomes, fateOf, outcomesByIssue } from "../src/report-outcomes.js";
import { RESOLVED_UPSTREAM } from "../src/retire.js";
import { NO_CHANGES, type IssueRecord } from "../src/state.js";
import type { LedgerEvent } from "../src/store.js";

const at = (second: number): string => new Date(Date.UTC(2026, 11, 20, 12, 0, second)).toISOString();

function record(key: string, sonarIssueKey: string, state: IssueRecord["state"], extra: Partial<IssueRecord> = {}): IssueRecord {
  return {
    key,
    target: "timber",
    sonarIssueKey,
    rule: "typescript:S2871",
    severity: "CRITICAL",
    filePath: "src/report.ts",
    line: 116,
    baseSha: "b".repeat(40),
    state,
    attempt: 0,
    tirionSessionId: `ps-${key}`,
    branch: `proofshift/${key}`,
    history: [],
    ...extra,
  };
}

function event(second: number, key: string, kind: string, detail: string, to?: IssueRecord["state"]): LedgerEvent {
  return { ts: at(second), agent: "fixer", key, kind, detail, ...(to === undefined ? {} : { to }) };
}

const queuedAt = (second: number, key: string): LedgerEvent => event(second, key, "queued", "S2871");
const refusedAt = (second: number, key: string, reason: string): LedgerEvent => event(second, key, "transition", reason, "REFUSED");
const mergedAt = (second: number, key: string): LedgerEvent => event(second, key, "transition", "PR merged", "MERGED");

function outcomesOf(records: IssueRecord[], events: LedgerEvent[]) {
  return outcomesByIssue(buildIssueViews(records, events));
}

describe("a no-change refusal that the ledger shows fixed (P12g)", () => {
  const merged = record("1b62d55f88", "S-116", "MERGED", { prNumber: 9 });

  it("counts it as fixed when a PR for the same rule and file merged after it was queued", () => {
    const refused = record("67c304cffc", "S-117", "REFUSED", { refusedReason: NO_CHANGES });
    const events = [
      queuedAt(0, merged.key),
      queuedAt(1, refused.key),
      mergedAt(10, merged.key),
      refusedAt(11, refused.key, NO_CHANGES),
    ];
    const outcomes = outcomesOf([merged, refused], events);
    expect(outcomes).toHaveLength(1);
    expect(countOutcomes(outcomes)).toEqual({ fixed: 1, refused: 0, open: 0, resolved: 0 });
    expect(outcomes[0]?.rekeyed.map((view) => view.key)).toEqual(["67c304cffc"]);
    const view = outcomes[0]?.views.find((item) => item.key === refused.key);
    expect(fateOf(outcomes, new Map(), view!)).toBe("Tirion made no changes; the issue was already merged in #9.");
  });

  it("also joins a refusal that carries the SonarQube-had-not-analysed note", () => {
    const reason = `${NO_CHANGES} (SonarQube had not analysed ${"c".repeat(40)} yet)`;
    const refused = record("67c304cffc", "S-117", "REFUSED", { refusedReason: reason });
    const events = [queuedAt(1, refused.key), queuedAt(2, merged.key), mergedAt(10, merged.key), refusedAt(11, refused.key, reason)];
    expect(countOutcomes(outcomesOf([merged, refused], events))).toEqual({ fixed: 1, refused: 0, open: 0, resolved: 0 });
  });

  it("keeps the refusal when no PR for that rule and file merged", () => {
    const refused = record("67c304cffc", "S-117", "REFUSED", { refusedReason: NO_CHANGES });
    const other = record("aaaaaaaaaa", "S-9", "MERGED", { prNumber: 3, filePath: "src/other.ts" });
    const events = [queuedAt(0, other.key), mergedAt(5, other.key), queuedAt(6, refused.key), refusedAt(11, refused.key, NO_CHANGES)];
    expect(countOutcomes(outcomesOf([other, refused], events))).toEqual({ fixed: 1, refused: 1, open: 0, resolved: 0 });
  });

  it("keeps the refusal when the merge came before the record was queued", () => {
    const refused = record("67c304cffc", "S-117", "REFUSED", { refusedReason: NO_CHANGES });
    const events = [queuedAt(0, merged.key), mergedAt(5, merged.key), queuedAt(6, refused.key), refusedAt(11, refused.key, NO_CHANGES)];
    expect(countOutcomes(outcomesOf([merged, refused], events))).toEqual({ fixed: 1, refused: 1, open: 0, resolved: 0 });
  });

  it("counts it as resolved when the same Sonar issue's later record was retired as resolved upstream", () => {
    const first = record("1111111111", "S-117", "REFUSED", { refusedReason: NO_CHANGES });
    const later = record("2222222222", "S-117", "REFUSED", { refusedReason: RESOLVED_UPSTREAM });
    const events = [
      queuedAt(0, first.key),
      refusedAt(5, first.key, NO_CHANGES),
      queuedAt(20, later.key),
      refusedAt(21, later.key, RESOLVED_UPSTREAM),
      event(21, later.key, "superseded", RESOLVED_UPSTREAM),
    ];
    expect(countOutcomes(outcomesOf([first, later], events))).toEqual({ fixed: 0, refused: 0, open: 0, resolved: 1 });
  });

  it("still counts a lone no-change refusal as refused", () => {
    const first = record("1111111111", "S-117", "REFUSED", { refusedReason: NO_CHANGES });
    const events = [queuedAt(0, first.key), refusedAt(5, first.key, NO_CHANGES)];
    expect(countOutcomes(outcomesOf([first], events))).toEqual({ fixed: 0, refused: 1, open: 0, resolved: 0 });
  });
});
