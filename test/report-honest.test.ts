import { describe, expect, it } from "vitest";
import { buildReport } from "../src/report.js";
import { buildIssueViews } from "../src/report-issues.js";
import { summarizeSpend } from "../src/report-ledger.js";
import { countOutcomes, outcomesByIssue } from "../src/report-outcomes.js";
import type { LedgerEvent } from "../src/store.js";
import { realDay, realLedger, realRecords } from "./fixtures/real-day.js";

function section(markdown: string, title: string): string {
  const start = markdown.indexOf(`## ${title}`);
  const next = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

const BROKE = "What broke, and what we did about it";

describe("the first real day, reported honestly (P12c)", () => {
  const built = buildReport(realDay());
  const { markdown } = built;

  it("counts Sonar issues in the headline: 11 fixed by 13 merged PRs, 1 refused, 0 open", () => {
    expect(built.document.headline).toBe(
      "3 crew runs, 40m06s of work · 13 PRs merged · 11 Sonar issues closed · 2 redundant merges · 1 refused · 0 still open · no crashes · $1.01 + unknown",
    );
  });

  it("groups the records by Sonar issue, and joins a re-keyed issue to the PR that fixed it", () => {
    const outcomes = outcomesByIssue(buildIssueViews(realRecords(), realLedger()));
    expect(outcomes).toHaveLength(12);
    expect(countOutcomes(outcomes)).toEqual({ fixed: 11, refused: 1, open: 0, resolved: 0 });
    const git = outcomes.find((item) => item.views.some((view) => view.key === "71c92f021a"));
    expect(git?.fix?.prNumber).toBe(2);
    expect(git?.views.map((view) => view.key)).toEqual(["71c92f021a", "58c22dfedd"]);
    const path = outcomes.find((item) => item.views.some((view) => view.key === "3b6923f5d3"));
    expect(path?.views.map((view) => view.key)).toEqual(["3b6923f5d3", "0e4b726ae5"]);
    expect(path?.outcome).toBe("refused");
  });

  it("says that the retries-exhausted attempt was refused by a pipeline bug and the issue fixed later in #2", () => {
    const broke = section(markdown, BROKE);
    expect(broke).toContain("S2871 in src/git.ts:");
    expect(broke).toContain("Attempt refused by a pipeline bug (Tirion's result file was missing, before the P12a fix); the issue was fixed later in #2.");
    expect(markdown).not.toContain("71c92f021a · S2871");
  });

  it("lists S4036 in src/verify.ts once, as one refused issue", () => {
    const refused = section(markdown, "What we refused to touch");
    expect(refused).toContain("We left 1 issue alone.");
    expect(refused.match(/S4036 in src\/verify\.ts/g)).toHaveLength(1);
    expect(refused).toContain("3b6923f5d3, 0e4b726ae5 · S4036 in src/verify.ts");
  });

  it("names the merge that closed each issue and calls a merge after it redundant", () => {
    const shipped = section(markdown, "What shipped");
    expect(shipped).toContain("We merged 13 PRs: 11 closed a Sonar issue, 2 redundant.");
    expect(shipped).toMatch(/\[#4\][^\n]*\| redundant: the issue was already closed by #3 \|/);
    expect(shipped).toMatch(/\[#9\][^\n]*\| redundant: the issue was already closed by #8 \|/);
    expect(shipped.match(/\| fixed \|/g)).toHaveLength(11);
    expect(section(markdown, BROKE)).toContain("Merged; redundant: the issue was already closed by #3.");
  });

  it("shows PR #1 with an unknown cost, not $0.00", () => {
    expect(section(markdown, "What shipped")).toMatch(/\[#1\][^\n]*\| 2 \| unknown \| fixed \|/);
  });

  it("keeps only the S4036 decision under Needs you, and moves the resolved errors to what broke", () => {
    const needs = section(markdown, "Needs you");
    const items = needs.split("\n").filter((line) => line.startsWith("- "));
    expect(items).toHaveLength(1);
    expect(items[0]).toContain("S4036 in src/verify.ts: needs a human decision: PATH handling in verify.ts");
    expect(needs).not.toContain("Something failed oddly");
    const broke = section(markdown, BROKE);
    for (const key of ["83598897e4", "d54bedba6f", "1a03b9d338"]) expect(broke).toContain(`Error from crew on ${key}: workflow failed in GATE_PASSED`);
    expect(broke).toContain("S8786 in src/tirion.ts later ended refused (resolved upstream: no longer open in SonarQube).");
  });

  it("reports Tirion runs of unknown cost and the rule-based triage as they were", () => {
    const receipt = section(markdown, "Receipt");
    expect(receipt).toContain("| Tirion | $1.01 known + 4 runs of unknown cost (before the P12a fix) · tokens unknown (Tirion reports USD only) |");
    expect(receipt).toContain("| Omega triage | 21 calls, rule-based, $0, no model tokens |");
    expect(receipt).not.toContain("87024");
    expect(receipt).not.toContain("Omega (triage)");
  });

  it("measures only the targets that have a measures_start that day", () => {
    const table = section(markdown, "Before → after");
    expect(table).toContain("### proofshift");
    expect(table).not.toContain("timber");
  });

  it("lists every crew run with how it ended, and the total", () => {
    const receipt = section(markdown, "Receipt");
    expect(receipt).toContain("| Crew runs | 3 runs |");
    expect(receipt).toContain("| Working time (sum of the crew runs) | 40m06s |");
    expect(receipt).toContain("| First event to last event (includes idle time between runs) | 1h04m |");
    expect(receipt).toContain("| Run 1 | 11:28 → 11:31 (3m22s), ended by signal |");
    expect(receipt).toContain("| Run 2 | 11:42 → 12:12 (29m43s), ended by signal |");
    expect(receipt).toContain("| Run 3 | 12:25 → 12:32 (7m01s), ended by backlog-empty |");
  });
});

describe("unknown cost and triage tokens", () => {
  const tirion = (detail: string): LedgerEvent => ({ ts: "2026-12-20T04:00:00.000Z", agent: "fixer", kind: "tirion", key: "k", detail });
  const triage = (detail: string, mode?: "model" | "rules"): LedgerEvent => ({
    ts: "2026-12-20T04:00:00.000Z",
    agent: "triage",
    kind: "triage",
    detail,
    ...(mode === undefined ? {} : { mode }),
  });

  it("counts usdMicros=0 and usdMicros=unknown as unknown, and says how many of each", () => {
    const spend = summarizeSpend([tirion("class=ok exit=0 usdMicros=0"), tirion("class=ok exit=0 usdMicros=unknown"), tirion("class=ok exit=0 usdMicros=50000")]);
    expect(spend).toMatchObject({ tirionMicros: 50_000, tirionUnknownRuns: 2, tirionZeroRuns: 1, tirionRuns: 3 });
    expect(spend.perKey.get("k")).toEqual({ micros: 50_000, runs: 3, unknownRuns: 2 });
  });

  it("counts no tokens and no cost for a decision the rules made, whatever the event says", () => {
    const spend = summarizeSpend([
      triage("route=fixer usdMicros=1234 tokens=7551 reason=r", "rules"),
      triage("route=fixer usdMicros=2000 tokens=100 reason=r", "model"),
    ]);
    expect(spend).toMatchObject({ triageCalls: 2, omegaMicros: 2000, omegaTokens: 100 });
    expect(summarizeSpend([triage("route=fixer usdMicros=0 tokens=7551 reason=r", "rules")]).omegaTokens).toBeUndefined();
  });
});

describe("operator notes", () => {
  const input = realDay();
  const note: LedgerEvent = {
    ts: "2026-12-21T02:00:00.000Z",
    agent: "operator",
    kind: "operator_note",
    about: "2026-12-20T05:12:10.000Z",
    detail: "stopped the crew by hand to rebuild after the duplicate PRs",
  };
  const built = buildReport({ ...input, events: [...input.events, note] });

  it("shows the note in what broke at the time it is about, labelled with when it was written", () => {
    const broke = section(built.markdown, BROKE);
    expect(broke).toContain(
      "- **12:12** operator note, written 2026-12-21T09:00:00+07:00: stopped the crew by hand to rebuild after the duplicate PRs",
    );
    const lines = broke.split("\n").filter((line) => line.startsWith("- "));
    const at = lines.findIndex((line) => line.includes("operator note"));
    expect(lines[at - 1]).toContain("**12:12**"); // between the 12:12 error and the 12:25 retirements
    expect(lines[at + 1]).toContain("**12:25**");
  });

  it("does not stretch the night's runtime, add a run or change a count", () => {
    expect(built.document.headline).toBe(buildReport(input).document.headline);
    expect(section(built.markdown, "Receipt")).toContain("| Crew runs | 3 runs |");
    expect(section(built.markdown, "Receipt")).toContain("| Working time (sum of the crew runs) | 40m06s |");
    expect(section(built.markdown, "Receipt")).toContain("| First event to last event (includes idle time between runs) | 1h04m |");
  });
});

describe("one Sonar issue under two keys", () => {
  it("does not join a refusal that is a decision to a later fix of the same rule and file", () => {
    const records = realRecords().map((record) =>
      record.key === "71c92f021a" ? { ...record, refusedReason: "needs_human: changes the public API" } : record,
    );
    const outcomes = outcomesByIssue(buildIssueViews(records, realLedger()));
    expect(countOutcomes(outcomes)).toEqual({ fixed: 11, refused: 2, open: 0, resolved: 0 });
  });

  it("does not join an attempt to a fix that was queued before it ended", () => {
    const early = realRecords().map((record) => (record.key === "58c22dfedd" ? { ...record, key: "58c22dfedd" } : record));
    const events = realLedger().map((event) =>
      event.key === "58c22dfedd" && event.kind === "queued" ? { ...event, ts: "2026-12-20T04:28:30.000Z" } : event,
    );
    expect(countOutcomes(outcomesByIssue(buildIssueViews(early, events))).refused).toBe(2);
  });

  it("counts an unfinished record as still open, and a retired one with no merge as resolved upstream", () => {
    const records = realRecords().map((record) => {
      if (record.key === "a7db76d453") return { ...record, state: "SONAR_PENDING" as const };
      return record;
    });
    const events = realLedger().filter((event) => !(event.key === "a7db76d453" && event.to === "MERGED"));
    const counts = countOutcomes(outcomesByIssue(buildIssueViews(records, events)));
    expect(counts.open).toBe(1);
    expect(counts.fixed).toBe(10);
  });
});
