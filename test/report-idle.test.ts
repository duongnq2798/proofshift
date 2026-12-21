import { describe, expect, it } from "vitest";
import { buildReport } from "../src/report.js";
import { idleMs, shiftMs, splitSessions, workingMs } from "../src/report-ledger.js";
import type { ReportInput } from "../src/report-types.js";
import type { LedgerEvent } from "../src/store.js";

const EMPTY: ReportInput = { date: "2026-12-20", events: [], records: [], targets: [] };
const MINUTE = 60_000;

function event(time: string, kind: string, detail = "x"): LedgerEvent {
  return { ts: `2026-12-20T${time}:00.000Z`, agent: "crew", kind, detail };
}

function section(markdown: string, title: string): string {
  const start = markdown.indexOf(`## ${title}`);
  const next = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

/** A 6h run: 2h and 30m of it idle. */
const STAYED = [
  event("08:00", "sweep"),
  event("09:00", "idle", "backlog empty; next scout at 2026-12-20T11:00:00.000Z"),
  event("11:00", "idle_end", "idle 2h00m"),
  event("12:00", "idle", "backlog empty; next scout at 2026-12-20T12:30:00.000Z"),
  event("12:30", "idle_end", "idle 30m00s"),
  event("14:00", "finished", "deadline after 6h00m, 1 issue(s) run"),
];

describe("idle time of a --stay run", () => {
  const sessions = splitSessions(STAYED);

  it("is left out of the working time", () => {
    expect(shiftMs(sessions)).toBe(360 * MINUTE);
    expect(idleMs(sessions)).toBe(150 * MINUTE);
    expect(workingMs(sessions)).toBe(210 * MINUTE);
  });

  it("ends an idle with no idle_end (a crash during the wait) at the run's last event", () => {
    const crashed = splitSessions([event("08:00", "sweep"), event("09:00", "idle"), event("09:30", "error", "killed")]);
    expect(idleMs(crashed)).toBe(30 * MINUTE);
    expect(workingMs(crashed)).toBe(60 * MINUTE);
  });

  it("adds nothing when the run never idled", () => {
    const plain = splitSessions([event("08:00", "sweep"), event("09:00", "finished")]);
    expect(idleMs(plain)).toBe(0);
    expect(workingMs(plain)).toBe(60 * MINUTE);
  });

  it("shows the shift, the working time and the idle time in the headline and the receipt", () => {
    const built = buildReport({ ...EMPTY, events: STAYED });
    expect(built.document.headline).toContain("Night shift 6h00m, of which 3h30m working (58%), 2h30m idle · ");
    const receipt = section(built.markdown, "Receipt");
    expect(receipt).toContain("| Shift (sum of the crew runs, idle included) | 6h00m |");
    expect(receipt).toContain("| Idle (backlog empty, waiting for the next scout) | 2h30m |");
    expect(receipt).toContain("| Working time (crew runs, idle excluded) | 3h30m |");
  });

  it("counts several runs in the headline", () => {
    const events = [...STAYED, event("15:00", "sweep"), event("15:20", "finished")];
    const built = buildReport({ ...EMPTY, events });
    expect(built.document.headline).toContain("2 crew runs, shift 6h20m, of which 3h50m working (61%), 2h30m idle · ");
  });

  it("keeps the old rows when there was no idle", () => {
    const built = buildReport({ ...EMPTY, events: [event("08:00", "sweep"), event("09:00", "finished")] });
    expect(built.markdown).not.toContain("| Shift (");
    expect(built.document.headline).toContain("Night shift 1h00m · ");
  });
});
