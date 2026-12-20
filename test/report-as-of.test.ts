import { describe, expect, it } from "vitest";
import { buildReport } from "../src/report.js";
import { creationTimes, endOfDay, recordAsOf, recordsAsOf } from "../src/report-as-of.js";
import type { HistoryEntry, IssueRecord, IssueState } from "../src/state.js";
import type { LedgerEvent } from "../src/store.js";

const DAY1 = "2026-12-20";
const DAY2 = "2026-12-21";

function step(at: string, from: IssueState, to: IssueState, note: string): HistoryEntry {
  return { at, from, to, note };
}

function record(key: string, state: IssueState, history: HistoryEntry[], extra: Partial<IssueRecord> = {}): IssueRecord {
  return {
    key,
    target: "timber",
    sonarIssueKey: `S-${key}`,
    rule: "typescript:S2871",
    severity: "MAJOR",
    filePath: `src/${key}.ts`,
    line: 1,
    baseSha: "b".repeat(40),
    state,
    attempt: 0,
    tirionSessionId: `ps-${key}`,
    branch: `proofshift/${key}`,
    history,
    ...extra,
  };
}

/** A ledger with one finished crew run on `date`. */
function ledger(date: string): LedgerEvent[] {
  return [
    { ts: `${date}T01:00:00.000Z`, agent: "crew", kind: "sweep", detail: "0 stale" },
    { ts: `${date}T09:00:00.000Z`, agent: "crew", kind: "finished", detail: "backlog-empty after 8h00m, 1 issue(s) run" },
  ];
}

function report(date: string, records: IssueRecord[]) {
  return buildReport({ date, events: ledger(date), records, targets: [], offsetMinutes: 0 });
}

const ready = step(`${DAY1}T02:00:00.000Z`, "QUEUED", "WORKTREE_READY", "worktree ready");
const running = step(`${DAY1}T02:01:00.000Z`, "WORKTREE_READY", "TIRION_RUNNING", "attempt 1");
const needsHuman = "needs_human: changes the public API";

describe("a past day's backlog is the backlog at the end of that day (P12p)", () => {
  const refusedOnDay2 = record(
    "1111111111",
    "REFUSED",
    [ready, running, step(`${DAY2}T03:00:00.000Z`, "TIRION_RUNNING", "REFUSED", needsHuman)],
    { refusedReason: needsHuman },
  );

  it("a record refused on day 2 is still open in day 1's report", () => {
    const { document, markdown } = report(DAY1, [refusedOnDay2]);
    expect(document.headline).toContain("0 refused · 1 still open");
    expect(markdown).toContain("We refused nothing.");
    expect(markdown).not.toContain("needs a human");
  });

  it("the same record is refused in day 2's report", () => {
    const { document, markdown } = report(DAY2, [refusedOnDay2]);
    expect(document.headline).toContain("1 refused · 0 still open");
    expect(markdown).toContain("needs a human: changes the public API");
  });

  it("a record requeued on day 2 still counts as refused in day 1's report", () => {
    const requeued = record(
      "2222222222",
      "QUEUED",
      [
        ready,
        running,
        step(`${DAY1}T03:00:00.000Z`, "TIRION_RUNNING", "REFUSED", needsHuman),
        step(`${DAY2}T04:00:00.000Z`, "REFUSED", "QUEUED", "requeued by operator: decided"),
      ],
    );
    const { document, markdown } = report(DAY1, [requeued]);
    expect(document.headline).toContain("1 refused · 0 still open");
    expect(markdown).toContain("needs a human: changes the public API");
    expect(report(DAY2, [requeued]).document.headline).toContain("0 refused · 1 still open");
  });

  it("a record first queued on day 2 is not in day 1's backlog", () => {
    const fresh = record("3333333333", "WORKTREE_READY", [step(`${DAY2}T02:00:00.000Z`, "QUEUED", "WORKTREE_READY", "worktree ready")]);
    expect(report(DAY1, [fresh]).document.headline).toContain("0 refused · 0 still open");
    expect(report(DAY2, [fresh]).document.headline).toContain("0 refused · 1 still open");
  });

  it("today's report is unchanged: the records as they are", () => {
    const merged = record(
      "4444444444",
      "MERGED",
      [ready, step(`${DAY2}T05:00:00.000Z`, "GATE_PASSED", "MERGED", "PR #7 merged")],
      { prNumber: 7 },
    );
    const open = record("5555555555", "TIRION_RUNNING", [ready, running]);
    const records = [refusedOnDay2, merged, open];
    const built = report(DAY2, records);
    expect(built.document.headline).toContain("1 refused · 1 still open");
    expect(report(DAY2, records.map((item) => ({ ...item }))).markdown).toBe(built.markdown);
  });

  it("a day's report does not change when a later day's history is added", () => {
    const before = record("6666666666", "TIRION_RUNNING", [ready, running]);
    const after = record(
      "6666666666",
      "REFUSED",
      [ready, running, step(`${DAY2}T06:00:00.000Z`, "TIRION_RUNNING", "REFUSED", needsHuman)],
      { refusedReason: needsHuman },
    );
    expect(report(DAY1, [after]).markdown).toBe(report(DAY1, [before]).markdown);
  });

  it("keeps a night that ran past midnight whole", () => {
    const late = step(`${DAY2}T01:30:00.000Z`, "TIRION_RUNNING", "REFUSED", needsHuman);
    const events: LedgerEvent[] = [...ledger(DAY1), { ts: late.at, agent: "verifier", key: "7777777777", kind: "transition", from: "TIRION_RUNNING", to: "REFUSED", detail: needsHuman }];
    const night = record("7777777777", "REFUSED", [ready, running, late], { refusedReason: needsHuman });
    const { document } = buildReport({ date: DAY1, events, records: [night], targets: [], offsetMinutes: 0 });
    expect(document.headline).toContain("1 refused · 0 still open");
  });
});

describe("a record exists from its queued event, not its first transition (P12q)", () => {
  const queuedEvent = (key: string, ts: string): LedgerEvent => ({ ts, agent: "scout", key, kind: "queued", detail: "an issue" });
  const firstOnDay2 = (key: string): IssueRecord =>
    record(key, "WORKTREE_READY", [step(`${DAY2}T02:00:00.000Z`, "QUEUED", "WORKTREE_READY", "worktree ready")]);
  const reportWith = (date: string, records: IssueRecord[], allEvents: LedgerEvent[]) =>
    buildReport({ date, events: ledger(date), allEvents, records, targets: [], offsetMinutes: 0 });

  it("a record queued on day 1 whose first transition is on day 2 is QUEUED in day 1's backlog", () => {
    const early = firstOnDay2("cccccccccc");
    const events = [queuedEvent(early.key, `${DAY1}T09:56:33.789Z`)];
    expect(reportWith(DAY1, [early], events).document.headline).toContain("0 refused · 1 still open");
    expect(recordAsOf(early, endOfDay(DAY1, 0), creationTimes(events))).toMatchObject({ state: "QUEUED", history: [] });
  });

  it("a record queued on day 2 is not in day 1's backlog", () => {
    const late = firstOnDay2("dddddddddd");
    const events = [queuedEvent(late.key, `${DAY2}T01:00:00.000Z`)];
    expect(reportWith(DAY1, [late], events).document.headline).toContain("0 refused · 0 still open");
    expect(reportWith(DAY2, [late], events).document.headline).toContain("0 refused · 1 still open");
  });

  it("with no ledger event, the first history entry still dates the record", () => {
    const bare = firstOnDay2("eeeeeeeeee");
    expect(reportWith(DAY1, [bare], []).document.headline).toContain("0 refused · 0 still open");
    expect(recordAsOf(bare, endOfDay(DAY1, 0), creationTimes([queuedEvent("other", `${DAY1}T01:00:00.000Z`)]))).toBeUndefined();
  });

  it("dates a record by its earliest queued event, else by its earliest event of any kind", () => {
    const events: LedgerEvent[] = [
      { ts: `${DAY1}T01:00:00.000Z`, agent: "verifier", key: "k1", kind: "transition", detail: "x" },
      queuedEvent("k1", `${DAY1}T05:00:00.000Z`),
      queuedEvent("k1", `${DAY2}T05:00:00.000Z`),
      { ts: `${DAY1}T03:00:00.000Z`, agent: "verifier", key: "k2", kind: "transition", detail: "x" },
      { ts: `${DAY1}T02:00:00.000Z`, agent: "crew", kind: "sweep", detail: "no key" },
    ];
    const times = creationTimes(events);
    expect(times.get("k1")).toBe(Date.parse(`${DAY1}T05:00:00.000Z`));
    expect(times.get("k2")).toBe(Date.parse(`${DAY1}T03:00:00.000Z`));
    expect(times.size).toBe(2);
  });
});

describe("recordAsOf", () => {
  const history = [
    ready,
    running,
    step(`${DAY1}T04:00:00.000Z`, "TIRION_RUNNING", "LOCAL_VERIFIED", "behavior gate passed"),
    step(`${DAY1}T04:01:00.000Z`, "LOCAL_VERIFIED", "PR_OPEN", "PR #9 open"),
    step(`${DAY2}T04:02:00.000Z`, "PR_OPEN", "REFUSED", "closed by a person"),
  ];
  const full = record("8888888888", "REFUSED", history, { prNumber: 9, headSha: "a".repeat(40), refusedReason: "closed by a person" });
  const cutoff = endOfDay(DAY1, 0);

  it("returns a record with nothing after the cutoff, or with no history, as it is", () => {
    expect(recordAsOf(full, endOfDay(DAY2, 0))).toBe(full);
    const bare = record("9999999999", "QUEUED", []);
    expect(recordAsOf(bare, cutoff)).toBe(bare);
  });

  it("replays the history up to the cutoff and drops what came later", () => {
    const then = recordAsOf(full, cutoff);
    expect(then?.state).toBe("PR_OPEN");
    expect(then?.history).toHaveLength(4);
    expect(then?.prNumber).toBe(9);
    expect(then).not.toHaveProperty("refusedReason");
    expect(full.state).toBe("REFUSED");
  });

  it("forgets a PR that was not open yet", () => {
    const then = recordAsOf(full, Date.parse(`${DAY1}T04:00:30.000Z`));
    expect(then?.state).toBe("LOCAL_VERIFIED");
    expect(then).not.toHaveProperty("prNumber");
    expect(then).not.toHaveProperty("headSha");
  });

  it("drops a record whose first entry is after the cutoff", () => {
    const first = record("aaaaaaaaaa", "WORKTREE_READY", [step(`${DAY2}T00:00:00.000Z`, "QUEUED", "WORKTREE_READY", "worktree ready")]);
    expect(recordAsOf(first, cutoff)).toBeUndefined();
    expect(recordsAsOf([first, full], cutoff).map((item) => item.key)).toEqual(["8888888888"]);
  });

  it("restores the refusal reason of a record refused by the cutoff and requeued later", () => {
    const requeued = record("bbbbbbbbbb", "QUEUED", [
      ready,
      step(`${DAY1}T05:00:00.000Z`, "WORKTREE_READY", "REFUSED", "refuse_paths"),
      step(`${DAY2}T05:00:00.000Z`, "REFUSED", "QUEUED", "requeued by operator: ok"),
    ]);
    const then = recordAsOf(requeued, cutoff);
    expect(then?.state).toBe("REFUSED");
    expect(then?.refusedReason).toBe("refuse_paths");
  });

  it("reads the day at the report's offset", () => {
    expect(endOfDay(DAY1, 0)).toBe(Date.parse(`${DAY2}T00:00:00.000Z`) - 1);
    expect(endOfDay(DAY1, 420)).toBe(Date.parse(`${DAY1}T17:00:00.000Z`) - 1);
    expect(endOfDay(DAY1, -300)).toBe(Date.parse(`${DAY2}T05:00:00.000Z`) - 1);
  });
});
