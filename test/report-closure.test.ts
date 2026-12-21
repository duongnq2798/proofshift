import { describe, expect, it } from "vitest";
import type { Runner } from "../src/git.js";
import { buildReport } from "../src/report.js";
import { parseSonarDate } from "../src/report-closure.js";
import { mergeSide } from "../src/report-issues.js";
import { collectSonarFacts } from "../src/report-sonar.js";
import { prFactKey, type ReportInput, type SonarFacts } from "../src/report-types.js";
import type { IssueRecord } from "../src/state.js";
import type { LedgerEvent } from "../src/store.js";
import { sha } from "./fixtures/report-facts.js";

const TARGETS = [{ name: "timber", repo: "owner/timber", sonarProject: "owner_timber" }];
const DAY = "2026-12-21";
/** The base branch gate reads, for the tests that do not look at them. */
const NO_GATE = { getGateHistory: () => Promise.resolve([]), getBranchGate: () => Promise.resolve({ status: "OK", conditions: [] }) };

interface Merge {
  key: string;
  issue: string;
  pr: number;
  /** When the MERGED transition happened (ISO). */
  at: string;
  file?: string;
}

function record(merge: Merge): IssueRecord {
  return {
    key: merge.key,
    target: "timber",
    sonarIssueKey: merge.issue,
    rule: "typescript:S2871",
    severity: "MAJOR",
    filePath: merge.file ?? "src/a.ts",
    line: 1,
    baseSha: "b".repeat(40),
    state: "MERGED",
    attempt: 0,
    tirionSessionId: `ps-${merge.key}`,
    branch: `proofshift/${merge.key}`,
    prNumber: merge.pr,
    history: [{ at: merge.at, from: "GATE_PASSED", to: "MERGED", note: `PR #${merge.pr} merged` }],
  };
}

function events(merges: readonly Merge[], inLedger: (merge: Merge) => boolean): LedgerEvent[] {
  const run: LedgerEvent[] = [
    { ts: `${DAY}T00:00:00.000Z`, agent: "crew", kind: "sweep", detail: "0 stale" },
    { ts: `${DAY}T09:00:00.000Z`, agent: "crew", kind: "finished", detail: "backlog-empty after 9h00m, 1 issue(s) run" },
  ];
  const own = merges.flatMap((merge): LedgerEvent[] => [
    inLedger(merge)
      ? { ts: merge.at, agent: "verifier", key: merge.key, kind: "transition", from: "GATE_PASSED", to: "MERGED", detail: `PR #${merge.pr} merged` }
      : { ts: `${DAY}T00:01:00.000Z`, agent: "reconcile", key: merge.key, kind: "reconcile", detail: "start: already done" },
  ]);
  return [run[0]!, ...own, run[1]!];
}

function input(merges: readonly Merge[], facts?: SonarFacts, inLedger: (merge: Merge) => boolean = () => true): ReportInput {
  return {
    date: DAY,
    events: events(merges, inLedger),
    records: merges.map(record),
    targets: TARGETS,
    offsetMinutes: 0,
    ...(facts === undefined ? {} : { facts }),
  };
}

/** SonarQube's side: each merge was analysed at `analysed` (Sonar's `+0000` date format), and each issue's `closeDate`. */
function factsOf(
  analysed: Record<number, string>,
  issues: Record<string, { status: string; resolution?: string; closeDate?: string }>,
  changedFiles: Record<number, number> = {},
): SonarFacts {
  return {
    issues,
    analyses: { owner_timber: Object.entries(analysed).map(([pr, date]) => ({ date, revision: sha(Number(pr)) })) },
    prs: Object.fromEntries(Object.keys(analysed).map((pr) => [prFactKey("timber", Number(pr)), { mergeCommit: sha(Number(pr)), changedFiles: changedFiles[Number(pr)] ?? 3 }])),
  };
}

function section(markdown: string, title: string): string {
  const start = markdown.indexOf(`## ${title}`);
  const next = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

const row = (markdown: string, pr: number): string => section(markdown, "What shipped").split("\n").find((line) => line.startsWith(`| [#${pr}]`)) ?? "";
const result = (markdown: string, pr: number): string => row(markdown, pr).split(" | ").at(-1)?.replace(/ \|$/, "") ?? "";

describe("which merge closed the Sonar issue (P12n)", () => {
  it("the Timber case: the first merge leaves the issue open, the second closes it", () => {
    const merges: Merge[] = [
      { key: "5555555555", issue: "AaKNU-enJ7EgO8WESueu", pr: 5, at: `${DAY}T01:00:00.000Z` },
      { key: "1717171717", issue: "AaKNU-enJ7EgO8WESueu", pr: 17, at: `${DAY}T02:00:00.000Z` },
    ];
    const facts = factsOf(
      { 5: "2026-12-21T01:00:30+0000", 17: "2026-12-21T02:00:30+0000" },
      { "AaKNU-enJ7EgO8WESueu": { status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-21T02:00:31+0000" } },
    );
    const { markdown, document } = buildReport(input(merges, facts));
    expect(result(markdown, 5)).toBe("did not close the Sonar issue (closed later by #17)");
    expect(result(markdown, 17)).toBe("fixed");
    expect(document.headline).toContain("2 PRs merged · 1 Sonar issue closed · 1 merge did not close its issue ·");
    expect(document.headline).not.toContain("duplicate");
  });

  it("says (still open) for a merge whose issue SonarQube still lists as open", () => {
    const merges: Merge[] = [{ key: "5555555555", issue: "K1", pr: 5, at: `${DAY}T01:00:00.000Z` }];
    const facts = factsOf({ 5: "2026-12-21T01:00:30+0000" }, { K1: { status: "OPEN" } });
    const { markdown, document } = buildReport(input(merges, facts));
    expect(result(markdown, 5)).toBe("did not close the Sonar issue (still open)");
    expect(document.headline).toContain("1 PR merged · 0 Sonar issues closed · 1 merge did not close its issue ·");
  });

  it("the Project A case: the first merge closes the issue, the second is redundant", () => {
    const merges: Merge[] = [
      { key: "3333333333", issue: "AaKNsjZ_Pz3OZibHMZB2", pr: 3, at: `${DAY}T01:00:00.000Z`, file: "src/plug-probe.ts" },
      { key: "4444444444", issue: "AaKNsjZ_Pz3OZibHMZB2", pr: 4, at: `${DAY}T01:30:00.000Z`, file: "src/plug-probe.ts" },
    ];
    const facts = factsOf(
      { 3: "2026-12-21T01:00:50+0000", 4: "2026-12-21T01:30:50+0000" },
      { AaKNsjZ_Pz3OZibHMZB2: { status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-21T01:00:51+0000" } },
    );
    const { markdown, document } = buildReport(input(merges, facts));
    expect(result(markdown, 3)).toBe("fixed");
    expect(result(markdown, 4)).toBe("redundant: the issue was already closed by #3");
    expect(document.headline).toContain("2 PRs merged · 1 Sonar issue closed · 1 redundant merge ·");
    expect(section(markdown, "What shipped")).toContain("We merged 2 PRs: 1 closed a Sonar issue, 1 redundant.");
    expect(section(markdown, "What shipped")).not.toContain("earlier day");
  });

  it("calls an empty-diff merge a no-op, whatever else applies", () => {
    const merges: Merge[] = [
      { key: "3333333333", issue: "K3", pr: 3, at: `${DAY}T01:00:00.000Z` },
      { key: "4444444444", issue: "K3", pr: 4, at: `${DAY}T01:30:00.000Z` },
    ];
    const facts = factsOf(
      { 3: "2026-12-21T01:00:50+0000", 4: "2026-12-21T01:30:50+0000" },
      { K3: { status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-21T01:00:51+0000" } },
      { 4: 0 },
    );
    const { markdown, document } = buildReport(input(merges, facts));
    expect(result(markdown, 4)).toBe("no-op");
    expect(result(markdown, 3)).toBe("fixed");
    expect(document.headline).toContain("2 PRs merged · 1 Sonar issue closed · 1 no-op merge ·");
  });

  it("says unknown, and does not guess, when SonarQube was not read", () => {
    const merges: Merge[] = [
      { key: "3333333333", issue: "K3", pr: 3, at: `${DAY}T01:00:00.000Z` },
      { key: "4444444444", issue: "K4", pr: 4, at: `${DAY}T01:30:00.000Z` },
    ];
    for (const facts of [undefined, { issues: {}, analyses: {}, prs: {} }]) {
      const { markdown, document } = buildReport(input(merges, facts));
      expect(result(markdown, 3)).toBe("unknown");
      expect(result(markdown, 4)).toBe("unknown");
      expect(document.headline).toContain("2 PRs merged · unknown Sonar issues closed ·");
    }
  });

  it("says unknown for a merge whose analysis cannot be found, and still names the others", () => {
    const merges: Merge[] = [
      { key: "3333333333", issue: "K3", pr: 3, at: `${DAY}T01:00:00.000Z` },
      { key: "4444444444", issue: "K3", pr: 4, at: `${DAY}T01:30:00.000Z` },
    ];
    const facts = factsOf({ 3: "2026-12-21T01:00:50+0000" }, { K3: { status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-21T01:00:51+0000" } });
    const { markdown, document } = buildReport(input(merges, facts));
    expect(result(markdown, 3)).toBe("fixed");
    expect(result(markdown, 4)).toBe("unknown");
    expect(document.headline).toContain("2 PRs merged · 1 Sonar issue closed · 1 merge unknown ·");
  });

  it("reads Sonar's +0000 dates", () => {
    expect(parseSonarDate("2026-12-21T05:52:31+0700")).toBe(Date.parse("2026-12-20T22:52:31Z"));
    expect(parseSonarDate(undefined)).toBeNaN();
  });
});

describe("a report counts only that day's merges (P12n)", () => {
  const merges: Merge[] = [
    { key: "2222222222", issue: "K2", pr: 2, at: "2026-12-20T05:00:00.000Z" },
    { key: "3333333333", issue: "K3", pr: 3, at: "2026-12-20T06:00:00.000Z" },
    { key: "1414141414", issue: "K14", pr: 14, at: `${DAY}T01:00:00.000Z` },
    { key: "1717171717", issue: "K3", pr: 17, at: `${DAY}T02:00:00.000Z` },
  ];
  const today = (merge: Merge): boolean => merge.at.startsWith(DAY);
  const facts = factsOf(
    { 2: "2026-12-20T05:00:30+0000", 3: "2026-12-20T06:00:30+0000", 14: "2026-12-21T01:00:30+0000", 17: "2026-12-21T02:00:30+0000" },
    {
      K2: { status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-20T05:00:31+0000" },
      K3: { status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-21T02:00:31+0000" },
      K14: { status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-21T01:00:31+0000" },
    },
  );
  const { markdown, document } = buildReport(input(merges, facts, today));

  it("does not list the merges of the day before, and says where they are", () => {
    const shipped = section(markdown, "What shipped");
    expect(row(markdown, 14)).not.toBe("");
    expect(row(markdown, 17)).not.toBe("");
    expect(row(markdown, 2)).toBe("");
    expect(row(markdown, 3)).toBe("");
    expect(shipped).toContain("2 PRs merged on earlier days are in those days' reports.");
    expect(shipped.indexOf("| [#17]")).toBeLessThan(shipped.indexOf("2 PRs merged on earlier days"));
  });

  it("counts only the merges of the day, and an issue closed by today's merge", () => {
    expect(document.headline).toContain("2 PRs merged · 2 Sonar issues closed ·");
    expect(result(markdown, 17)).toBe("fixed");
  });

  it("prints no earlier-days line when every merge is from the day", () => {
    const all = buildReport(input(merges.slice(2), facts));
    expect(section(all.markdown, "What shipped")).not.toContain("earlier day");
  });
});

describe("merges on earlier and on later days are counted apart (P12o)", () => {
  const at = (pr: number, when: string): Merge => ({ key: `${pr}${pr}${pr}${pr}${pr}`, issue: `K${pr}`, pr, at: when });
  const early = (pr: number): Merge => at(pr, "2026-12-20T05:00:00.000Z");
  const later = (pr: number): Merge => at(pr, "2026-12-22T05:00:00.000Z");
  const today = (pr: number): Merge => at(pr, `${DAY}T01:00:00.000Z`);
  const shippedOf = (merges: readonly Merge[]): string =>
    section(buildReport(input(merges, undefined, (merge) => merge.at.startsWith(DAY))).markdown, "What shipped");

  it("a day with only later merges", () => {
    const shipped = shippedOf([today(1), later(14), later(15), later(16), later(17)]);
    expect(shipped).toContain("4 PRs merged on later days are in those days' reports.");
    expect(shipped).not.toContain("earlier day");
    expect(shippedOf([today(1), later(14)])).toContain("1 PR merged on a later day is in that day's report.");
  });

  it("a day with only earlier merges", () => {
    const shipped = shippedOf([today(1), early(2), early(3)]);
    expect(shipped).toContain("2 PRs merged on earlier days are in those days' reports.");
    expect(shipped).not.toContain("later day");
    expect(shippedOf([today(1), early(2)])).toContain("1 PR merged on an earlier day is in that day's report.");
  });

  it("a day with both", () => {
    expect(shippedOf([today(1), early(2), early(3), later(4)])).toContain(
      "2 PRs merged on earlier days and 1 on a later day are in those days' reports.",
    );
    expect(shippedOf([today(1), early(2), later(4), later(5)])).toContain(
      "1 PR merged on an earlier day and 2 on later days are in those days' reports.",
    );
  });

  it("a day with neither prints no line", () => {
    const shipped = shippedOf([today(1), today(2)]);
    expect(shipped).not.toContain("earlier day");
    expect(shipped).not.toContain("later day");
  });

  it("reads the merge's day at the report's offset", () => {
    const merge = at(2, `${DAY}T18:00:00.000Z`);
    const view = { key: merge.key, record: record(merge), state: "MERGED", prNumber: 2, events: [] };
    expect(mergeSide(view, DAY, 0)).toBe("earlier");
    expect(mergeSide(view, DAY, 360)).toBe("later");
  });
});

describe("collectSonarFacts", () => {
  const merges: Merge[] = [
    { key: "2222222222", issue: "K2", pr: 2, at: "2026-12-20T05:00:00.000Z" },
    { key: "1717171717", issue: "K2", pr: 17, at: `${DAY}T02:00:00.000Z` },
    { key: "9999999999", issue: "K9", pr: 9, at: "2026-12-20T05:30:00.000Z" },
  ];
  const day = input(merges, undefined, (merge) => merge.pr === 17);

  it("asks about the issues merged that day and every merge of them, nothing else", async () => {
    const asked: string[] = [];
    const run: Runner = (_file, args) => {
      asked.push(args.join(" "));
      return Promise.resolve({ stdout: JSON.stringify({ mergeCommit: { oid: sha(Number(args[2])) }, changedFiles: 2 }), stderr: "" });
    };
    const sonar = {
      getIssueClosure: (key: string) => {
        asked.push(`issue ${key}`);
        return Promise.resolve({ status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-21T02:00:31+0000" });
      },
      listAnalyses: (project: string) => {
        asked.push(`analyses ${project}`);
        return Promise.resolve([{ date: "2026-12-21T02:00:30+0000", revision: sha(17) }]);
      },
      ...NO_GATE,
    };
    const { facts, warnings } = await collectSonarFacts(day, { sonar, run });
    expect(warnings).toEqual([]);
    expect(asked.sort()).toEqual([
      "analyses owner_timber",
      "issue K2",
      "pr view 17 --repo owner/timber --json mergeCommit,changedFiles",
      "pr view 2 --repo owner/timber --json mergeCommit,changedFiles",
    ]);
    expect(facts.prs[prFactKey("timber", 17)]).toEqual({ mergeCommit: sha(17), changedFiles: 2 });
    expect(facts.issues["K2"]?.status).toBe("CLOSED");
  });

  it("leaves what it could not read unset, warns, and the report says unknown", async () => {
    const sonar = {
      getIssueClosure: () => Promise.reject(new Error("HTTP 503")),
      listAnalyses: () => Promise.resolve([]),
      ...NO_GATE,
    };
    const run: Runner = () => Promise.reject(new Error("gh: not logged in"));
    const { facts, warnings } = await collectSonarFacts(day, { sonar, run });
    expect(facts.issues).toEqual({});
    expect(facts.prs).toEqual({});
    expect(warnings.join("\n")).toMatch(/Sonar issue K2: HTTP 503/);
    expect(warnings.join("\n")).toMatch(/PR #17 of owner\/timber: gh: not logged in/);
    expect(result(buildReport({ ...day, facts }).markdown, 17)).toBe("unknown");
  });
});
