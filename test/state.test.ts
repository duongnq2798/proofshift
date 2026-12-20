import { describe, expect, it } from "vitest";
import {
  ALLOWED_TRANSITIONS,
  ISSUE_STATES,
  IllegalTransitionError,
  OPERATOR_TRANSITIONS,
  canTransition,
  isTerminal,
  nextAfterFailure,
  requeue,
  transition,
  type IssueRecord,
  type IssueState,
} from "../src/state.js";

const NOW = new Date("2026-12-20T22:30:00.000Z");

function record(state: IssueState = "QUEUED", attempt = 0): IssueRecord {
  return {
    key: "abc1234567",
    target: "timber",
    sonarIssueKey: "AX1",
    rule: "typescript:S2871",
    severity: "MAJOR",
    filePath: "src/a.ts",
    line: 3,
    baseSha: "deadbeef",
    state,
    attempt,
    tirionSessionId: "ps-abc1234567",
    branch: "proofshift/abc1234567",
    history: [],
  };
}

const ALLOWED: [IssueState, IssueState][] = [
  ["QUEUED", "WORKTREE_READY"],
  ["QUEUED", "REFUSED"],
  ["WORKTREE_READY", "TIRION_RUNNING"],
  ["WORKTREE_READY", "REFUSED"],
  ["TIRION_RUNNING", "LOCAL_VERIFIED"],
  ["TIRION_RUNNING", "LOCAL_VERIFY_FAILED"],
  ["TIRION_RUNNING", "REFUSED"],
  ["TIRION_RUNNING", "TIRION_RUNNING"],
  ["LOCAL_VERIFY_FAILED", "TIRION_RUNNING"],
  ["LOCAL_VERIFY_FAILED", "REFUSED"],
  ["LOCAL_VERIFIED", "PR_OPEN"],
  ["LOCAL_VERIFIED", "REFUSED"],
  ["PR_OPEN", "SONAR_PENDING"],
  ["PR_OPEN", "REFUSED"],
  ["SONAR_PENDING", "GATE_PASSED"],
  ["SONAR_PENDING", "GATE_FAILED"],
  ["SONAR_PENDING", "LOCAL_VERIFIED"],
  ["SONAR_PENDING", "SONAR_PENDING"],
  ["SONAR_PENDING", "REFUSED"],
  ["GATE_FAILED", "TIRION_RUNNING"],
  ["GATE_FAILED", "REFUSED"],
  ["GATE_PASSED", "MERGED"],
  ["GATE_PASSED", "LOCAL_VERIFIED"],
  ["GATE_PASSED", "REFUSED"],
];

describe("transition table", () => {
  it.each(ALLOWED)("allows %s -> %s", (from, to) => {
    const next = transition(record(from), to, "because", NOW);
    expect(next.state).toBe(to);
    expect(next.history).toEqual([{ at: NOW.toISOString(), from, to, note: "because" }]);
  });

  it("allows exactly the listed edges and no others", () => {
    const allowed = new Set(ALLOWED.map(([from, to]) => `${from}>${to}`));
    for (const from of ISSUE_STATES) {
      for (const to of ISSUE_STATES) {
        const expected = allowed.has(`${from}>${to}`);
        expect(ALLOWED_TRANSITIONS[from].includes(to), `${from} -> ${to}`).toBe(expected);
      }
    }
  });

  it.each<[IssueState, IssueState]>([
    ["QUEUED", "MERGED"],
    ["QUEUED", "TIRION_RUNNING"],
    ["LOCAL_VERIFIED", "MERGED"],
    ["PR_OPEN", "GATE_PASSED"],
    ["TIRION_RUNNING", "GATE_FAILED"],
    ["MERGED", "QUEUED"],
    ["REFUSED", "TIRION_RUNNING"],
  ])("rejects %s -> %s", (from, to) => {
    expect(() => transition(record(from), to, "x", NOW)).toThrow(IllegalTransitionError);
  });

  it("is pure: the input record is not mutated", () => {
    const before = record("QUEUED");
    const snapshot = structuredClone(before);
    const next = transition(before, "WORKTREE_READY", "ok", NOW);
    expect(before).toEqual(snapshot);
    expect(next).not.toBe(before);
  });

  it("records the reason when refusing", () => {
    const next = transition(record("QUEUED"), "REFUSED", "path refused", NOW);
    expect(next.refusedReason).toBe("path refused");
  });

  it("marks only MERGED and REFUSED as terminal", () => {
    expect(ISSUE_STATES.filter(isTerminal)).toEqual(["MERGED", "REFUSED"]);
  });
});

describe("requeue (the operator edge out of REFUSED)", () => {
  const refused = (): IssueRecord => ({
    ...record("REFUSED", 2),
    prNumber: 4,
    headSha: "h".repeat(40),
    refusedReason: "retries exhausted",
    history: [{ at: "2026-12-20T01:00:00.000Z", from: "LOCAL_VERIFY_FAILED", to: "REFUSED", note: "retries exhausted" }],
  });

  it("is the only edge out of REFUSED, and the automatic table does not hold it", () => {
    expect(OPERATOR_TRANSITIONS).toEqual({ REFUSED: ["QUEUED"] });
    expect(ALLOWED_TRANSITIONS.REFUSED).toEqual([]);
    expect(() => transition(refused(), "QUEUED", "auto", NOW)).toThrow(IllegalTransitionError);
    expect(canTransition("REFUSED", "QUEUED")).toBe(false);
  });

  it("moves REFUSED to QUEUED, resets the attempt, clears the refusal and the PR, and keeps the history", () => {
    const next = requeue(refused(), "flaky sandbox", NOW);
    expect(next).toMatchObject({ state: "QUEUED", attempt: 0, baseSha: "deadbeef", branch: "proofshift/abc1234567" });
    expect(next).not.toHaveProperty("refusedReason");
    expect(next).not.toHaveProperty("prNumber");
    expect(next).not.toHaveProperty("headSha");
    expect(next.history).toHaveLength(2);
    expect(next.history.at(-1)).toEqual({
      at: NOW.toISOString(),
      from: "REFUSED",
      to: "QUEUED",
      note: "requeued by operator: flaky sandbox",
    });
  });

  it("is pure", () => {
    const before = refused();
    const snapshot = structuredClone(before);
    requeue(before, "again", NOW);
    expect(before).toEqual(snapshot);
  });

  it.each(ISSUE_STATES.filter((state) => state !== "REFUSED"))("rejects a %s record", (state) => {
    expect(() => requeue(record(state), "x", NOW)).toThrow(IllegalTransitionError);
  });
});

describe("attempt counting", () => {
  it("does not count a resume", () => {
    const next = transition(record("TIRION_RUNNING", 0), "TIRION_RUNNING", "resume", NOW);
    expect(next.attempt).toBe(0);
  });

  it("counts a local verification failure", () => {
    const next = transition(record("TIRION_RUNNING", 0), "LOCAL_VERIFY_FAILED", "red", NOW);
    expect(next.attempt).toBe(1);
  });

  it("counts a failed Sonar gate", () => {
    const next = transition(record("SONAR_PENDING", 1), "GATE_FAILED", "gate", NOW);
    expect(next.attempt).toBe(2);
  });

  it("does not count other edges", () => {
    expect(transition(record("TIRION_RUNNING", 1), "LOCAL_VERIFIED", "ok", NOW).attempt).toBe(1);
    expect(transition(record("LOCAL_VERIFY_FAILED", 1), "TIRION_RUNNING", "retry", NOW).attempt).toBe(1);
    expect(transition(record("GATE_PASSED", 1), "LOCAL_VERIFIED", "rebase", NOW).attempt).toBe(1);
  });
});

describe("nextAfterFailure", () => {
  it("retries while attempts remain", () => {
    expect(nextAfterFailure(record("LOCAL_VERIFY_FAILED", 1), 2)).toEqual({ to: "TIRION_RUNNING" });
  });

  it("refuses when retries are exhausted", () => {
    expect(nextAfterFailure(record("GATE_FAILED", 2), 2)).toEqual({
      to: "REFUSED",
      reason: "retries exhausted",
    });
  });

  it("refuses immediately when no retries are allowed", () => {
    expect(nextAfterFailure(record("LOCAL_VERIFY_FAILED", 0), 0).to).toBe("REFUSED");
  });

  it("feeds a REFUSED transition that keeps the reason", () => {
    const failed = record("LOCAL_VERIFY_FAILED", 2);
    const decision = nextAfterFailure(failed, 2);
    expect(decision.to).toBe("REFUSED");
    if (decision.to === "REFUSED") {
      expect(transition(failed, decision.to, decision.reason, NOW).refusedReason).toBe(
        "retries exhausted",
      );
    }
  });
});
