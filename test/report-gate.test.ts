import { describe, expect, it } from "vitest";
import type { Runner } from "../src/git.js";
import { buildReport } from "../src/report.js";
import { findCrashes, sonarWaitMs, sonarWaitSumMs, splitSessions, workingMs } from "../src/report-ledger.js";
import { redSince, resolveBaseGate } from "../src/report-gate.js";
import { timeSplit } from "../src/report-document.js";
import { collectMeasures } from "../src/report-measures.js";
import { collectSonarFacts, type ReportSonar } from "../src/report-sonar.js";
import type { GatePointFact, ReportInput } from "../src/report-types.js";
import type { LedgerEvent } from "../src/store.js";
import { reportFixture } from "./fixtures/report-fixture.js";

const MIN = 60_000;

/** `minute` minutes after 22:00 on 2026-12-22. */
function at(minute: number): string {
  return new Date(Date.UTC(2026, 11, 22, 22, minute)).toISOString();
}

const crew = (minute: number, kind: string, detail = ""): LedgerEvent => ({ ts: at(minute), agent: "crew", kind, detail });
const move = (minute: number, key: string, from: string, to: string): LedgerEvent => ({
  ts: at(minute),
  agent: "verifier",
  kind: "transition",
  key,
  from,
  to,
  detail: "",
});
const enter = (minute: number, key: string): LedgerEvent => move(minute, key, "PR_OPEN", "SONAR_PENDING");
const leave = (minute: number, key: string): LedgerEvent => move(minute, key, "SONAR_PENDING", "GATE_PASSED");

function waits(events: LedgerEvent[]): { union: number; sum: number; work: number | undefined } {
  const sessions = splitSessions(events);
  const crashes = findCrashes(events, sessions);
  return { union: sonarWaitMs(events, crashes, sessions), sum: sonarWaitSumMs(events, crashes), work: workingMs(sessions) };
}

describe("sonarWaitMs: the wall-clock time at least one PR waited", () => {
  it("gives the union, not the sum, when PRs wait at the same time", () => {
    const events = [crew(0, "sweep"), enter(10, "a"), enter(20, "b"), leave(30, "a"), leave(40, "b"), crew(60, "finished", "deadline")];
    expect(waits(events)).toMatchObject({ union: 30 * MIN, sum: 40 * MIN });
  });

  it("gives the sum when the waits are disjoint", () => {
    const events = [crew(0, "sweep"), enter(10, "a"), leave(20, "a"), enter(30, "b"), leave(45, "b"), crew(60, "finished", "deadline")];
    expect(waits(events)).toMatchObject({ union: 25 * MIN, sum: 25 * MIN });
  });

  it("removes the time the crew was down after a crash", () => {
    const events = [
      crew(0, "sweep"),
      enter(10, "a"),
      enter(15, "b"),
      { ts: at(20), agent: "fixer", kind: "step", key: "a", detail: "" },
      crew(30, "sweep"),
      leave(40, "a"),
      leave(50, "b"),
      crew(60, "finished", "deadline"),
    ];
    // Pending from 10 to 50, minus the 10 minutes between the last entry before the kill (20) and the restart (30).
    expect(waits(events)).toMatchObject({ union: 30 * MIN, sum: 45 * MIN });
  });

  it("counts only inside the crew runs: not between runs, not while idle", () => {
    const events = [
      crew(0, "sweep"),
      enter(10, "a"),
      crew(20, "idle"),
      crew(40, "idle_end"),
      crew(50, "finished", "signal"),
      crew(100, "sweep"),
      leave(120, "a"),
      crew(130, "finished", "signal"),
    ];
    const { union, work } = waits(events);
    expect(union).toBe(40 * MIN);
    expect(work).toBe(60 * MIN);
    expect(union).toBeLessThanOrEqual(work ?? 0);
  });

  it("never exceeds the working time, however many PRs wait together", () => {
    const keys = ["a", "b", "c"];
    const events = [crew(0, "sweep"), ...keys.map((key) => enter(10, key)), crew(60, "finished", "deadline")];
    const { union, sum, work } = waits(events);
    expect(sum).toBe(150 * MIN);
    expect(union).toBe(50 * MIN);
    expect(union).toBeLessThanOrEqual(work ?? 0);
  });

  it("is 0 for an empty ledger", () => {
    expect(sonarWaitMs([], [])).toBe(0);
  });
});

describe("timeSplit", () => {
  it("splits the working time into working and waiting", () => {
    expect(timeSplit(100 * MIN, 25 * MIN)).toBe("75% working, 25% waiting");
  });

  it("is never below 0% or above 100%, even when the wait is longer than the working time", () => {
    expect(timeSplit(100 * MIN, 126 * MIN)).toBe("0% working, 100% waiting");
    expect(timeSplit(100 * MIN, -5 * MIN)).toBe("100% working, 0% waiting");
  });

  it("is unknown without working time", () => {
    expect(timeSplit(undefined, 5 * MIN)).toBe("unknown");
    expect(timeSplit(0, 5 * MIN)).toBe("unknown");
  });

  it("the receipt shows the union and the sum, and a share between 0% and 100%", () => {
    const keys = ["a", "b", "c"];
    const events = [crew(0, "sweep"), ...keys.map((key) => enter(10, key)), ...keys.map((key) => leave(50, key)), crew(60, "finished", "deadline")];
    const { markdown } = buildReport({ date: "2026-12-22", events, records: [], targets: [] });
    expect(markdown).toContain("| Waiting on SonarQube (wall clock: at least one PR waiting) | 40m00s |");
    expect(markdown).toContain("| Waiting on SonarQube, summed over PRs | 2h00m |");
    expect(markdown).toContain("| Working vs waiting (time we were up) | 33% working, 67% waiting |");
  });
});

// ------------------------------------------------------------- base gate

const HISTORY: GatePointFact[] = [
  { date: "2026-12-22T21:30:00+0000", value: "OK" },
  { date: "2026-12-22T23:00:00+0000", value: "ERROR" },
  { date: "2026-12-23T01:00:00+0000", value: "OK" },
  { date: "2026-12-23T03:33:59+0000", value: "ERROR" },
  { date: "2026-12-23T04:30:00+0000", value: "ERROR" },
];

const FAILING = { status: "ERROR", metricKey: "new_duplicated_lines_density", comparator: "GT", errorThreshold: "3", actualValue: "12.0" };

function fakeSonar(extra: Partial<ReportSonar> = {}): ReportSonar & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    getIssueClosure: () => Promise.resolve(undefined),
    listAnalyses: () => Promise.resolve([]),
    getGateHistory: (project, branch) => {
      asked.push(`history ${project} ${branch}`);
      return Promise.resolve(HISTORY);
    },
    getBranchGate: (project, branch) => {
      asked.push(`now ${project} ${branch}`);
      return Promise.resolve({ status: "ERROR", conditions: [{ status: "OK", metricKey: "bugs" }, FAILING] });
    },
    ...extra,
  };
}

async function reportWith(sonar: ReportSonar, input: ReportInput = reportFixture()): Promise<{ markdown: string; warnings: string[] }> {
  // `gh` is faked: the merges are not what these tests look at, so their facts stay the fixture's own.
  const run: Runner = () => Promise.resolve({ stdout: JSON.stringify({ mergeCommit: { oid: "a".repeat(40) }, changedFiles: 1 }), stderr: "" });
  const { facts, warnings } = await collectSonarFacts(input, { sonar, run });
  const withGates = { ...input.facts!, gateHistory: facts.gateHistory ?? {}, gateNow: facts.gateNow ?? {} };
  return { markdown: buildReport({ ...input, facts: withGates }).markdown, warnings };
}

function needsYou(markdown: string): string[] {
  const start = markdown.indexOf("## Needs you");
  const end = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, end).split("\n").filter((line) => line.startsWith("- "));
}

const GATE_ROW = /^\| Quality gate \(base branch\) \| (.+) \| (.+) \| (.+) \|$/m;

describe("the base branch quality gate", () => {
  it("reads Before and After from the history at the shift's measures times", async () => {
    const sonar = fakeSonar();
    const { markdown, warnings } = await reportWith(sonar);
    expect(warnings).toEqual([]);
    expect(sonar.asked).toEqual(["history owner_timber main", "now owner_timber main"]);
    // Before: the first measures_start (22:00:05) sees OK. After: the last measures_end (05:00:20 next day) sees ERROR.
    expect(GATE_ROW.exec(markdown)?.slice(1)).toEqual(["OK", "ERROR", "worse"]);
  });

  it("puts a red base branch first in Needs you, with the live failing conditions and a link", async () => {
    const { markdown } = await reportWith(fakeSonar());
    const items = needsYou(markdown);
    expect(items[0]).toContain("timber: the quality gate of the base branch (main) is red since the analysis of 03:33.");
    expect(items[0]).toContain("Now: new_duplicated_lines_density 12.0 (error if > 3).");
    expect(items[0]).not.toContain("bugs");
    expect(items[0]).toContain("(https://sonarcloud.io/summary/new_code?id=owner_timber&branch=main)");
    // It counts toward the cap of three: the fixture's own items are pushed down.
    expect(items).toHaveLength(3);
    expect(markdown).toContain("2 more items below; we kept this list to 3.");
  });

  it("says the gate is green now when the live gate no longer reports ERROR", async () => {
    const { markdown } = await reportWith(fakeSonar({ getBranchGate: () => Promise.resolve({ status: "OK", conditions: [] }) }));
    expect(needsYou(markdown)[0]).toContain("It is green now.");
  });

  it("adds no Needs-you item when the gate is green after the night", async () => {
    const green = [...HISTORY.slice(0, 3), { date: "2026-12-23T04:00:00+0000", value: "OK" }];
    const sonar = fakeSonar();
    sonar.getGateHistory = (project, branch) => {
      sonar.asked.push(`history ${project} ${branch}`);
      return Promise.resolve(green);
    };
    const { markdown } = await reportWith(sonar);
    expect(GATE_ROW.exec(markdown)?.slice(1)).toEqual(["OK", "OK", "unchanged"]);
    expect(markdown).not.toContain("the quality gate of the base branch");
    expect(sonar.asked).toEqual(["history owner_timber main"]);
  });

  it("says unknown and warns when the history cannot be read", async () => {
    const sonar = fakeSonar({ getGateHistory: () => Promise.reject(new Error("HTTP 503")) });
    const { markdown, warnings } = await reportWith(sonar);
    expect(warnings.join("\n")).toMatch(/could not read the quality gate history of owner_timber \(main\): HTTP 503/);
    expect(GATE_ROW.exec(markdown)?.slice(1)).toEqual(["unknown", "unknown", "unknown"]);
    expect(markdown).not.toContain("the quality gate of the base branch");
  });

  it("says unknown and warns when the history has no value at that time", async () => {
    const late = [{ date: "2026-12-23T04:30:00+0000", value: "OK" }];
    const { markdown, warnings } = await reportWith(fakeSonar({ getGateHistory: () => Promise.resolve(late) }));
    expect(warnings.join("\n")).toMatch(/no base branch quality gate value for timber \(before\)/);
    expect(GATE_ROW.exec(markdown)?.slice(1)).toEqual(["unknown", "OK", "unknown"]);
  });

  it("still flags the red gate when only the live read fails", async () => {
    const sonar = fakeSonar({ getBranchGate: () => Promise.reject(new Error("HTTP 500")) });
    const { markdown, warnings } = await reportWith(sonar);
    expect(warnings.join("\n")).toMatch(/could not read the quality gate of owner_timber \(main\) now: HTTP 500/);
    expect(needsYou(markdown)[0]).toContain("is red since the analysis of 03:33.");
    expect(needsYou(markdown)[0]).not.toContain("Now:");
  });

  it("prefers the gate the crew logged in the ledger, and does not need the history for it", () => {
    const input = reportFixture();
    const events = input.events.map((event): LedgerEvent => {
      if (event.kind === "measures_start") return { ...event, detail: `${event.detail} quality_gate=OK` };
      if (event.kind === "measures_end") return { ...event, detail: `${event.detail} quality_gate=ERROR` };
      return event;
    });
    const measured = collectMeasures(events)[0]!;
    expect(resolveBaseGate(measured, undefined)).toEqual({ before: "OK", after: "ERROR" });
    expect(resolveBaseGate(measured, [{ date: "2026-12-22T21:30:00+0000", value: "ERROR" }])).toEqual({ before: "OK", after: "ERROR" });
    const { markdown } = buildReport({ ...input, events });
    expect(GATE_ROW.exec(markdown)?.slice(1)).toEqual(["OK", "ERROR", "worse"]);
    expect(needsYou(markdown)[0]).toContain("the quality gate of the base branch (main) is red.");
  });

  it("falls back to the history when the ledger says unknown or NONE", () => {
    const input = reportFixture();
    const events = input.events.map((event): LedgerEvent => (event.kind.startsWith("measures_") ? { ...event, detail: `${event.detail} quality_gate=unknown` } : event));
    const measured = collectMeasures(events)[0]!;
    expect(resolveBaseGate(measured, HISTORY)).toEqual({ before: "OK", after: "ERROR" });
  });

  it("uses the target's configured base branch in the calls and the link", async () => {
    const input = reportFixture();
    const sonar = fakeSonar();
    const targets = input.targets.map((target) => ({ ...target, baseBranch: "develop" }));
    const { markdown } = await reportWith(sonar, { ...input, targets });
    expect(sonar.asked).toEqual(["history owner_timber develop", "now owner_timber develop"]);
    expect(needsYou(markdown)[0]).toContain("branch=develop)");
  });
});

describe("redSince", () => {
  const day = Date.parse("2026-12-22T00:00:00Z");

  it("is the first ERROR after the last OK in the day", () => {
    expect(redSince(HISTORY, day, Date.parse("2026-12-23T05:00:00Z"))).toBe(Date.parse("2026-12-23T03:33:59Z"));
  });

  it("ignores values before the day began and after the end of the shift", () => {
    expect(redSince(HISTORY, day, Date.parse("2026-12-23T00:00:00Z"))).toBe(Date.parse("2026-12-22T23:00:00Z"));
    expect(redSince(HISTORY, Date.parse("2026-12-24T00:00:00Z"), undefined)).toBeUndefined();
  });

  it("is the first ERROR of the day when the day has no OK", () => {
    const red = [HISTORY[1]!, HISTORY[3]!];
    expect(redSince(red, day, undefined)).toBe(Date.parse("2026-12-22T23:00:00Z"));
  });
});
