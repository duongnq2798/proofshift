import { describe, expect, it } from "vitest";
import type { SonarIssue } from "../src/sonar.js";
import type { IssueRecord } from "../src/state.js";
import type { VerifyItemResult, VerifyOutcome } from "../src/verify.js";
import {
  buildPrBody,
  buildPrTitle,
  formatGateFeedback,
  formatVerifyFeedback,
  renderBehaviorTable,
  withFeedback,
} from "../src/workflow-text.js";

const RECORD: IssueRecord = {
  key: "abc1234567",
  target: "timber",
  sonarIssueKey: "AX1",
  rule: "typescript:S2871",
  severity: "CRITICAL",
  filePath: "model-builder/src/hypergraph.ts",
  line: 42,
  baseSha: "b".repeat(40),
  state: "LOCAL_VERIFIED",
  attempt: 0,
  tirionSessionId: "ps-abc1234567",
  branch: "proofshift/abc1234567",
  history: [],
};

function result(extra: Partial<VerifyItemResult> = {}): VerifyItemResult {
  return { cmd: "npm run lint", mode: "pass", exitCode: 0, durationMs: 2500, outputTail: "clean", ok: true, ...extra };
}

const NO_REGRESSION = result({
  cmd: "make gate | tee",
  mode: "no-regression",
  exitCode: 1,
  head: { count: 8, lines: ["x"] },
  baseline: { count: 8, lines: ["x"], cmd: "c", baseSha: "b", exitCode: 1, recordedAt: "t" },
  newDefects: [],
});

const OUTCOME: VerifyOutcome = { ok: true, results: [result(), NO_REGRESSION], skipped: ["cd orchestrator && npm test"] };

describe("renderBehaviorTable", () => {
  it("has one row per command with mode, result, defect counts and time", () => {
    const lines = renderBehaviorTable(OUTCOME).split("\n");
    expect(lines[0]).toBe("| Command | Mode | Result | Defects (base → head) | Time |");
    expect(lines[2]).toBe("| `npm run lint` | pass | pass |  | 2.5s |");
    expect(lines[3]).toBe("| `make gate \\| tee` | no-regression | pass | 8 → 8 | 2.5s |");
    expect(lines.at(-1)).toBe("Skipped (diff does not touch their package): `cd orchestrator && npm test`");
  });

  it("shows the reason of a failure and handles an empty outcome", () => {
    const failed: VerifyOutcome = { ok: false, results: [result({ ok: false, reason: "exit code 1" })], skipped: [] };
    expect(renderBehaviorTable(failed)).toContain("FAIL (exit code 1)");
    expect(renderBehaviorTable(undefined)).toBe("_No behavior checks were run._");
    expect(renderBehaviorTable({ ok: true, results: [], skipped: [] })).toBe("_No behavior checks were run._");
  });
});

describe("pull request text", () => {
  it("builds a title from the Tirion summary, trimmed to one line", () => {
    expect(buildPrTitle(RECORD, { summary: "sort with\na comparator", behaviorRisk: "" })).toBe(
      "fix(typescript:S2871): sort with a comparator",
    );
    expect(buildPrTitle(RECORD, { summary: "x".repeat(300), behaviorRisk: "" })).toHaveLength(100);
  });

  it("without a Tirion summary, names the rule, the first 60 characters of the Sonar message and the location", () => {
    const message = "Provide a compare function that depends on \"String.localeCompare\", to reliably sort elements alphabetically.";
    const title = buildPrTitle(RECORD, undefined, message);
    expect(title).toBe(
      `fix(typescript:S2871): ${message.slice(0, 60)} (model-builder/src/hypergraph.ts:42)`,
    );
    expect(message.slice(0, 60)).toBe('Provide a compare function that depends on "String.localeCom');
    expect(buildPrTitle(RECORD, { summary: "  ", behaviorRisk: "" }, "Short message")).toBe(
      "fix(typescript:S2871): Short message (model-builder/src/hypergraph.ts:42)",
    );
  });

  it("leaves the line off a title for an issue with no line, and never prints the old generic title", () => {
    const title = buildPrTitle({ ...RECORD, line: 0 }, undefined, "Remove this\n assignment");
    expect(title).toBe("fix(typescript:S2871): Remove this assignment (model-builder/src/hypergraph.ts)");
    expect(buildPrTitle(RECORD, undefined)).not.toContain("fix issue in");
  });

  it("builds a body with issue, rule, summary, gate table and the key", () => {
    const body = buildPrBody({
      record: RECORD,
      message: "Provide a compare function",
      notes: { summary: "sort with a comparator", behaviorRisk: "order may change for mixed case" },
      verify: OUTCOME,
    });
    expect(body).toContain("- Sonar issue: `AX1`");
    expect(body).toContain("- Rule: `typescript:S2871` (CRITICAL)");
    expect(body).toContain("- Location: `model-builder/src/hypergraph.ts:42`");
    expect(body).toContain("- Message: Provide a compare function");
    expect(body).toContain("sort with a comparator");
    expect(body).toContain("order may change for mixed case");
    expect(body).toContain("| Command | Mode |");
    expect(body.trimEnd().endsWith("ProofShift-Key: abc1234567")).toBe(true);
  });

  it("copes with missing Tirion notes and a missing line", () => {
    const body = buildPrBody({ record: { ...RECORD, line: 0 } });
    expect(body).toContain("_Tirion gave no summary._");
    expect(body).toContain("- Location: `model-builder/src/hypergraph.ts`");
    expect(body).toContain("_No behavior checks were run._");
  });
});

describe("feedback", () => {
  it("lists only the failing commands, with new defects and the output tail", () => {
    const text = formatVerifyFeedback({
      ok: false,
      skipped: [],
      results: [
        result(),
        result({
          cmd: "make gate",
          mode: "no-regression",
          ok: false,
          exitCode: 1,
          reason: "1 new defect line(s)",
          newDefects: ["FAIL roof overlap"],
          outputTail: "FAIL roof overlap",
        }),
      ],
    });
    expect(text).toContain("failed the local behavior checks");
    expect(text).toContain("### `make gate` (no-regression): 1 new defect line(s)");
    expect(text).toContain("- FAIL roof overlap");
    expect(text).not.toContain("npm run lint");
  });

  it("lists failed gate conditions and the issues on the PR, capped", () => {
    const issues: SonarIssue[] = Array.from({ length: 22 }, (_, i) => ({
      key: `I${i}`,
      rule: "typescript:S1000",
      severity: "MAJOR",
      type: "CODE_SMELL",
      component: "p:a.ts",
      filePath: "a.ts",
      line: i === 0 ? undefined : i,
      message: `smell ${i}`,
      status: "OPEN",
    }));
    const text = formatGateFeedback(
      [
        { status: "ERROR", metricKey: "new_reliability_rating", comparator: "GT", errorThreshold: "1", actualValue: "2" },
        { status: "OK", metricKey: "new_coverage" },
      ],
      issues,
    );
    expect(text).toContain("- new_reliability_rating: ERROR, actual 2, threshold GT 1");
    expect(text).not.toContain("new_coverage");
    expect(text).toContain("- typescript:S1000 (MAJOR) a.ts: smell 0");
    expect(text).toContain("- typescript:S1000 (MAJOR) a.ts:19: smell 19");
    expect(text).not.toContain("smell 20");
    expect(text).toContain("… and 2 more");
  });

  it("says so when the gate reports no failed condition and no issue", () => {
    const text = formatGateFeedback([], []);
    expect(text).toContain("- (none reported)");
    expect(text).toContain("- (none listed)");
  });

  it("appends feedback to the prompt only when there is some", () => {
    expect(withFeedback("task", undefined)).toBe("task");
    expect(withFeedback("task", "  ")).toBe("task");
    expect(withFeedback("task", "it failed")).toBe("task\n\n---\nit failed");
  });
});
