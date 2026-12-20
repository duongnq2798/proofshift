import { describe, expect, it } from "vitest";
import { buildReport } from "../src/report.js";
import { describeRun, splitSessions, workingMs } from "../src/report-ledger.js";
import type { ReportInput } from "../src/report-types.js";
import type { LedgerEvent } from "../src/store.js";

const EMPTY: ReportInput = { date: "2026-12-20", events: [], records: [], targets: [] };
const SPAN_LABEL = "First event to last event (includes idle time between runs)";

function at(time: string): string {
  return `2026-12-20T${time}:00.000Z`;
}

function event(time: string, agent: string, kind: string, detail: string): LedgerEvent {
  return { ts: at(time), agent, kind, detail };
}

/** One crew run: its `sweep` entry, then its stop entry. */
function run(start: string, end: string, endKind = "finished"): LedgerEvent[] {
  return [event(start, "crew", "sweep", "0 stale Tirion session(s) swept"), event(end, "crew", endKind, "signal after a while, 0 issue(s) run")];
}

function note(time: string, about: string): LedgerEvent {
  return { ...event(time, "operator", "operator_note", "written after the runs"), about: at(about) };
}

function section(markdown: string, title: string): string {
  const start = markdown.indexOf(`## ${title}`);
  const next = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

/** The real pattern: three runs in the morning, one in the afternoon, idle hours between them. */
const FOUR_RUNS = [...run("08:00", "08:10"), ...run("09:00", "09:30", "shutdown"), ...run("11:00", "11:20"), ...run("15:00", "15:20")];

describe("a day with several runs and idle gaps (P12e)", () => {
  const built = buildReport({ ...EMPTY, events: FOUR_RUNS });

  it("headlines the sum of the run durations, not the first-to-last span", () => {
    expect(built.document.headline).toContain("4 crew runs, 1h20m of work · ");
    expect(built.markdown).not.toContain("Night shift 7h20m");
  });

  it("keeps the run list and labels the working time and the span", () => {
    const receipt = section(built.markdown, "Receipt");
    expect(receipt).toContain("| Crew runs | 4 runs |");
    expect(receipt).toContain("| Run 1 | 08:00 → 08:10 (10m00s), ended by signal |");
    expect(receipt).toContain("| Run 4 | 15:00 → 15:20 (20m00s), ended by signal |");
    expect(receipt).toContain("| Working time (sum of the crew runs) | 1h20m |");
    expect(receipt).toContain(`| ${SPAN_LABEL} | 7h20m |`);
  });

  it("splits working and waiting over the working time, not over the idle gaps", () => {
    expect(section(built.markdown, "Receipt")).toContain("| Working vs waiting (time we were up) | 100% working, 0% waiting |");
  });
});

describe("an operator note or event written after the last run", () => {
  const events = [...FOUR_RUNS, note("20:00", "09:10")];
  const built = buildReport({ ...EMPTY, events });

  it("does not stretch the working time or the span", () => {
    expect(built.document.headline).toContain("4 crew runs, 1h20m of work · ");
    const receipt = section(built.markdown, "Receipt");
    expect(receipt).toContain("| Working time (sum of the crew runs) | 1h20m |");
    expect(receipt).toContain(`| ${SPAN_LABEL} | 7h20m |`);
  });

  it("does not stretch a run that an event outside any run follows", () => {
    const requeued = event("10:00", "operator", "requeued", "reason");
    const sessions = splitSessions([...run("08:00", "08:10"), requeued, ...run("11:00", "11:20")]);
    expect(sessions).toHaveLength(2);
    expect(describeRun(sessions[0] as (typeof sessions)[number])).toMatchObject({ start: Date.parse(at("08:00")), end: Date.parse(at("08:10")) });
    expect(workingMs(sessions)).toBe(30 * 60_000);
  });

  it("still ends a killed run at its last event", () => {
    const sessions = splitSessions([event("08:00", "crew", "sweep", "swept"), event("08:45", "crew", "tirion", "x"), ...run("09:00", "09:10")]);
    expect(workingMs(sessions)).toBe(55 * 60_000);
  });
});

describe("a single-run night", () => {
  const built = buildReport({ ...EMPTY, events: [...run("01:00", "07:41"), note("12:00", "03:00")] });

  it("keeps the current headline form", () => {
    expect(built.document.headline).toContain("Night shift 6h41m · ");
    expect(built.document.headline).not.toContain("crew runs");
  });

  it("reports the same working time and span in the receipt", () => {
    const receipt = section(built.markdown, "Receipt");
    expect(receipt).toContain("| Crew runs | 1 run |");
    expect(receipt).toContain("| Working time (sum of the crew runs) | 6h41m |");
    expect(receipt).toContain(`| ${SPAN_LABEL} | 6h41m |`);
  });
});
