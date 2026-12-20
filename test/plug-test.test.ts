import { describe, expect, it } from "vitest";
import { crewFlags, parsePlugArgs, planKill, seededRandom, triageUsed } from "../src/plug-args.js";
import { renderReport } from "../src/plug-report.js";
import { emptySnapshot, judge, parseLedgerText, type Snapshot, type VerdictInput } from "../src/plug-verdict.js";
import type { LedgerEvent } from "../src/store.js";

const KEY = "aaaaaaaaaa";
const OTHER = "bbbbbbbbbb";
let tick = 0;

function event(partial: Partial<LedgerEvent> & Pick<LedgerEvent, "kind">): LedgerEvent {
  tick++;
  return { ts: new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString(), agent: "x", detail: "", ...partial };
}

function move(key: string, from: string, to: string): LedgerEvent {
  return event({ kind: "transition", key, from, to });
}

const reconcileOf = (key: string): LedgerEvent => event({ kind: "reconcile", agent: "reconcile", key, detail: "resumeTirion" });
const tirionCall = (key: string): LedgerEvent => event({ kind: "tirion", key, detail: "class=ok" });
const step = (key: string, name: string): LedgerEvent => event({ kind: "step", key, detail: `${name} finished in X` });
const text = (events: readonly LedgerEvent[]): string => events.map((e) => `${JSON.stringify(e)}\n`).join("");

const GOOD: Snapshot = {
  localBranches: [`proofshift/${KEY}`, `proofshift/${OTHER}`],
  remoteBranches: [`proofshift/${KEY}`, `proofshift/${OTHER}`],
  prs: [
    { number: 1, branch: `proofshift/${KEY}`, state: "MERGED" },
    { number: 2, branch: `proofshift/${OTHER}`, state: "MERGED" },
  ],
  commits: [
    { sha: "1".repeat(40), key: KEY, attempt: 1 },
    { sha: "2".repeat(40), key: OTHER, attempt: 1 },
  ],
};

/** The plug is pulled while KEY runs Tirion; after the restart the crew resumes KEY and then does OTHER. */
const BEFORE = [move(KEY, "QUEUED", "WORKTREE_READY"), move(KEY, "WORKTREE_READY", "TIRION_RUNNING")];
const CLEAN_AFTER = [
  reconcileOf(KEY),
  tirionCall(KEY),
  move(KEY, "TIRION_RUNNING", "LOCAL_VERIFIED"),
  move(KEY, "GATE_PASSED", "MERGED"),
  move(OTHER, "SONAR_PENDING", "MERGED"),
];

function input(over: Partial<VerdictInput> = {}): VerdictInput {
  const preKillLedger = over.preKillLedger ?? text(BEFORE);
  return { issues: 2, flightKey: KEY, preKillLedger, finalLedger: preKillLedger + text(CLEAN_AFTER), finalSnapshot: GOOD, ...over };
}

function check(verdict: ReturnType<typeof judge>, name: string) {
  const found = verdict.checks.find((item) => item.name === name);
  if (found === undefined) throw new Error(`no check ${name}`);
  return found;
}

describe("judge", () => {
  it("passes a clean resume", () => {
    const verdict = judge(input());
    expect(verdict.checks.map((c) => `${c.name}:${c.ok}`)).toEqual([
      "No duplicate work:true",
      "Resumed, not restarted:true",
      "Ledger intact:true",
      "Issues finished:true",
    ]);
    expect(verdict.pass).toBe(true);
    expect(verdict.stateAtKill[KEY]).toBe("TIRION_RUNNING");
    expect(verdict.reconciles.map((note) => note.key)).toEqual([KEY]);
  });

  it("fails when a key has two PRs", () => {
    const prs = [...GOOD.prs, { number: 3, branch: `proofshift/${KEY}`, state: "OPEN" }];
    const verdict = judge(input({ finalSnapshot: { ...GOOD, prs } }));
    expect(check(verdict, "No duplicate work").ok).toBe(false);
    expect(check(verdict, "No duplicate work").details.join()).toContain("2 PRs");
    expect(verdict.pass).toBe(false);
  });

  describe("one Sonar issue, more than one PR", () => {
    // The second real run: the same S2871 issue (src/plug-probe.ts:47) got two records because the file's blob
    // changed, and both PRs were merged (#3 and #4). Likewise #13 and #14 for one issue in src/tirion.ts.
    const FIRST = "161465c913";
    const SECOND = "274c460de7";
    const ISSUE = "AaKNsjZ_Pz3OZibHMZB2";
    const snapshot = (prs: Snapshot["prs"]): Snapshot => ({
      localBranches: [`proofshift/${FIRST}`, `proofshift/${SECOND}`],
      remoteBranches: [`proofshift/${FIRST}`, `proofshift/${SECOND}`],
      prs,
      commits: [
        { sha: "1".repeat(40), key: FIRST, attempt: 1, sonarIssue: ISSUE },
        { sha: "2".repeat(40), key: SECOND, attempt: 1, sonarIssue: ISSUE },
      ],
    });
    const merged = snapshot([
      { number: 3, branch: `proofshift/${FIRST}`, state: "MERGED" },
      { number: 4, branch: `proofshift/${SECOND}`, state: "MERGED" },
    ]);
    const finish = (extra: LedgerEvent[] = []) => {
      const preKillLedger = text(BEFORE);
      return { preKillLedger, finalLedger: preKillLedger + text([...CLEAN_AFTER, ...extra]) };
    };

    it("fails for the duplicate pattern of the second real run", () => {
      const verdict = judge(input({ finalSnapshot: merged, ...finish() }));
      expect(check(verdict, "No duplicate work").ok).toBe(false);
      expect(check(verdict, "No duplicate work").details.join()).toContain(`Sonar issue ${ISSUE}: 2 PRs not closed as superseded (#3, #4)`);
      expect(verdict.pass).toBe(false);
    });

    it("fails for two open PRs of one issue (#13 and #14)", () => {
      const open = snapshot([
        { number: 13, branch: `proofshift/${FIRST}`, state: "OPEN" },
        { number: 14, branch: `proofshift/${SECOND}`, state: "OPEN" },
      ]);
      expect(check(judge(input({ finalSnapshot: open, ...finish() })), "No duplicate work").details.join()).toContain("(#13, #14)");
    });

    it("passes when the older PR was closed as superseded", () => {
      const closed = snapshot([
        { number: 3, branch: `proofshift/${FIRST}`, state: "CLOSED" },
        { number: 4, branch: `proofshift/${SECOND}`, state: "MERGED" },
      ]);
      const superseded = event({ kind: "superseded", agent: "scout", key: FIRST, detail: `superseded by ${SECOND} (file changed since it was queued)` });
      expect(check(judge(input({ finalSnapshot: closed, ...finish([superseded]) })), "No duplicate work").ok).toBe(true);
    });

    it("still fails when a PR was closed by someone else and no record says it was superseded", () => {
      const closed = snapshot([
        { number: 3, branch: `proofshift/${FIRST}`, state: "CLOSED" },
        { number: 4, branch: `proofshift/${SECOND}`, state: "MERGED" },
      ]);
      expect(check(judge(input({ finalSnapshot: closed, ...finish() })), "No duplicate work").ok).toBe(false);
    });

    it("does not mix up two different issues", () => {
      const other = { ...merged, commits: merged.commits.map((commit, index) => ({ ...commit, sonarIssue: `ISSUE-${index}` })) };
      expect(check(judge(input({ finalSnapshot: other, ...finish() })), "No duplicate work").ok).toBe(true);
    });
  });

  it("fails when a key has two branches or two commits for one attempt", () => {
    const branches = judge(input({ finalSnapshot: { ...GOOD, remoteBranches: [...GOOD.remoteBranches, `proofshift/${KEY}-2`] } }));
    expect(check(branches, "No duplicate work").details.join()).toContain("2 branches");
    const commits = judge(input({ finalSnapshot: { ...GOOD, commits: [...GOOD.commits, { sha: "3".repeat(40), key: KEY, attempt: 1 }] } }));
    expect(check(commits, "No duplicate work").details.join()).toContain("attempt 1: 2 commits");
  });

  describe("a squash merge on the base branch", () => {
    // The first real plug-test (Timber): GitHub's squash merge of PR #10 copied the trailers of Tirion's commit.
    const branchCommit = { sha: "7".repeat(40), key: KEY, attempt: 1, subject: "fix: sort with a comparator" };
    const squash = { sha: "b".repeat(40), key: KEY, attempt: 1, subject: "fix: sort with a comparator (#1)", onBase: true };
    const withCommits = (commits: Snapshot["commits"]): Snapshot => ({ ...GOOD, commits: [...GOOD.commits.slice(1), ...commits] });

    it("is the merge of the attempt, not a second attempt", () => {
      expect(check(judge(input({ finalSnapshot: withCommits([branchCommit, squash]) })), "No duplicate work").ok).toBe(true);
    });

    it("is a second attempt when its PR number is not the key's merged PR", () => {
      const other = { ...squash, subject: "fix: sort with a comparator (#2)" };
      expect(check(judge(input({ finalSnapshot: withCommits([branchCommit, other]) })), "No duplicate work").ok).toBe(false);
      const open = { ...GOOD, prs: [{ number: 1, branch: `proofshift/${KEY}`, state: "OPEN" }, ...GOOD.prs.slice(1)] };
      expect(check(judge(input({ finalSnapshot: { ...open, commits: [branchCommit, squash] } })), "No duplicate work").ok).toBe(false);
    });

    it("still fails for two non-merge commits of one key and attempt", () => {
      const second = { ...branchCommit, sha: "8".repeat(40) };
      const verdict = judge(input({ finalSnapshot: withCommits([branchCommit, second, squash]) }));
      expect(check(verdict, "No duplicate work").details.join()).toContain("attempt 1: 2 commits");
    });

    it("still fails for two PRs of one key", () => {
      const prs = [...GOOD.prs, { number: 10, branch: `proofshift/${KEY}`, state: "MERGED" }];
      const verdict = judge(input({ finalSnapshot: { ...withCommits([branchCommit, squash]), prs } }));
      expect(check(verdict, "No duplicate work").details.join()).toContain("2 PRs");
    });
  });

  it("counts a commit seen on the local and the remote branch once", () => {
    const same = { ...GOOD, commits: [...GOOD.commits, { sha: "1".repeat(40), key: KEY, attempt: 1 }] };
    expect(check(judge(input({ finalSnapshot: same })), "No duplicate work").ok).toBe(true);
  });

  it("fails when a merged issue is sent to Tirion again", () => {
    const before = [...BEFORE, move(OTHER, "TIRION_RUNNING", "LOCAL_VERIFIED"), move(OTHER, "GATE_PASSED", "MERGED")];
    const after = [...CLEAN_AFTER, tirionCall(OTHER)];
    const preKillLedger = text(before);
    const verdict = judge(input({ preKillLedger, finalLedger: preKillLedger + text(after) }));
    expect(check(verdict, "No duplicate work").ok).toBe(false);
    expect(check(verdict, "No duplicate work").details.join()).toContain(`${OTHER}: sent to Tirion again`);
  });

  it("fails when a LOCAL_VERIFIED issue runs its fix step again, but not after a legitimate retry", () => {
    const before = [...BEFORE, move(OTHER, "TIRION_RUNNING", "LOCAL_VERIFIED")];
    const preKillLedger = text(before);
    const again = judge(input({ preKillLedger, finalLedger: preKillLedger + text([...CLEAN_AFTER, step(OTHER, "fix")]) }));
    expect(check(again, "No duplicate work").details.join()).toContain("fix step ran again");
    const retry = [...CLEAN_AFTER, move(OTHER, "GATE_FAILED", "TIRION_RUNNING"), tirionCall(OTHER)];
    expect(check(judge(input({ preKillLedger, finalLedger: preKillLedger + text(retry) })), "No duplicate work").ok).toBe(true);
  });

  it("fails when the issue in flight starts over instead of reconciling", () => {
    const restart = [move(KEY, "QUEUED", "WORKTREE_READY"), ...CLEAN_AFTER.slice(1)];
    const preKillLedger = text(BEFORE);
    const verdict = judge(input({ preKillLedger, finalLedger: preKillLedger + text(restart) }));
    expect(check(verdict, "Resumed, not restarted").ok).toBe(false);
  });

  it("fails when the issue in flight has no event after the restart", () => {
    const preKillLedger = text(BEFORE);
    const verdict = judge(input({ preKillLedger, finalLedger: preKillLedger + text([move(OTHER, "QUEUED", "MERGED")]) }));
    expect(check(verdict, "Resumed, not restarted").ok).toBe(false);
  });

  it("allows a torn last line at the kill point", () => {
    const preKillLedger = `${text(BEFORE)}{"ts":"2026-01-01T00:`;
    const verdict = judge(input({ preKillLedger, finalLedger: `${preKillLedger}\n${text(CLEAN_AFTER)}` }));
    expect(check(verdict, "Ledger intact").ok).toBe(true);
    expect(check(verdict, "Ledger intact").details.join()).toContain("torn line at the kill point");
    expect(verdict.pass).toBe(true);
  });

  it("fails a torn line anywhere else", () => {
    const midway = `${text(BEFORE)}{"ts":"oops\n`;
    const before = judge(input({ preKillLedger: midway, finalLedger: midway + text(CLEAN_AFTER) }));
    expect(check(before, "Ledger intact").ok).toBe(false);
    const preKillLedger = text(BEFORE);
    const after = judge(input({ preKillLedger, finalLedger: `${preKillLedger}{"broken\n${text(CLEAN_AFTER)}` }));
    expect(check(after, "Ledger intact").ok).toBe(false);
  });

  it("fails a ledger that was rewritten", () => {
    const verdict = judge(input({ finalLedger: text(CLEAN_AFTER) }));
    expect(check(verdict, "Ledger intact").details.join()).toContain("append-only");
  });

  it("fails when too few issues finish", () => {
    const verdict = judge(input({ issues: 3 }));
    expect(check(verdict, "Issues finished").ok).toBe(false);
  });
});

describe("parseLedgerText", () => {
  it("keeps events, reports bad complete lines and a torn tail", () => {
    const parsed = parseLedgerText('{"kind":"a"}\nnot json\n\n{"kind":"b"}\n{"kind"');
    expect(parsed.events.map((e) => e.kind)).toEqual(["a", "b"]);
    expect(parsed.badLines).toEqual(["not json"]);
    expect(parsed.tornTail).toBe(true);
  });

  it("reads a last line without a newline when it is complete", () => {
    const parsed = parseLedgerText('{"kind":"a"}');
    expect(parsed.events).toHaveLength(1);
    expect(parsed.tornTail).toBe(false);
  });
});

describe("arguments", () => {
  it("parses the flags and applies defaults", () => {
    expect(parsePlugArgs([])).toEqual({ config: "proofshift.yml", issues: 3, fixture: false, keep: false });
    expect(parsePlugArgs(["--config", "c.yml", "--target", "t", "--issues", "2", "--at", "PR_OPEN", "--seed", "7", "--fixture"])).toEqual({
      config: "c.yml",
      target: "t",
      issues: 2,
      at: "PR_OPEN",
      seed: 7,
      fixture: true,
      keep: false,
    });
  });

  it("parses --triage and --hours", () => {
    expect(parsePlugArgs(["--triage", "rules", "--hours", "1.5"])).toEqual({
      config: "proofshift.yml",
      issues: 3,
      triage: "rules",
      hours: 1.5,
      fixture: false,
      keep: false,
    });
    expect(parsePlugArgs(["--triage", "model"]).triage).toBe("model");
  });

  it("rejects bad --triage and --hours values", () => {
    expect(() => parsePlugArgs(["--triage", "magic"])).toThrow('--triage must be "model" or "rules"');
    expect(() => parsePlugArgs(["--triage", ""])).toThrow(/--triage/);
    for (const bad of ["0", "abc", ""]) expect(() => parsePlugArgs(["--hours", bad])).toThrow(/--hours must be a positive number/);
    expect(() => parsePlugArgs(["--hours=-1"])).toThrow(/--hours must be a positive number/);
    expect(() => parsePlugArgs(["--hours"])).toThrow();
  });

  it("builds the crew arguments for every launch, with the flags only when given", () => {
    expect(crewFlags("c.yml", "t", 2)).toEqual(["--config", "c.yml", "--target", "t", "--max-issues", "2"]);
    const args = parsePlugArgs(["--triage", "rules", "--hours", "2"]);
    const first = crewFlags("c.yml", "t", 2, args);
    expect(first).toEqual(["--config", "c.yml", "--target", "t", "--max-issues", "2", "--triage", "rules", "--hours", "2"]);
    expect(crewFlags("c.yml", "t", 2, args)).toEqual(first);
    expect(crewFlags("c.yml", "t", 2, { triage: "model" })).toEqual(["--config", "c.yml", "--target", "t", "--max-issues", "2", "--triage", "model"]);
  });

  it("reports the triage mode the crew defaults to when none is given", () => {
    expect(triageUsed({})).toBe("model");
    expect(triageUsed({ triage: "rules" })).toBe("rules");
  });

  it("rejects bad values", () => {
    expect(() => parsePlugArgs(["--at", "MERGED"])).toThrow(/--at must be one of/);
    expect(() => parsePlugArgs(["--issues", "0"])).toThrow(/--issues/);
    expect(() => parsePlugArgs(["--seed", "x"])).toThrow(/--seed/);
    expect(() => parsePlugArgs(["--nope"])).toThrow();
  });

  it("picks the same state for the same seed, and honors --at", () => {
    expect(planKill({ seed: 5 }, () => 1)).toEqual(planKill({ seed: 5 }, () => 2));
    expect(planKill({ seed: 5 }, () => 1).seedGenerated).toBe(false);
    expect(planKill({ at: "PR_OPEN" }, () => 9)).toEqual({ at: "PR_OPEN", seed: 9, seedGenerated: true });
    const seen = new Set(Array.from({ length: 50 }, (_, seed) => planKill({ seed }, () => 0).at));
    expect(seen.size).toBeGreaterThan(1);
    expect(seededRandom(1)()).toBeLessThan(1);
  });
});

describe("renderReport", () => {
  const base = {
    fixture: true,
    target: "fixture",
    issues: 2,
    triage: "rules",
    at: "TIRION_RUNNING" as const,
    seed: 3,
    seedGiven: false,
    flightKey: KEY,
    command: "crew",
    startedAt: new Date(0),
    killedAt: new Date(5000),
    restartedAt: new Date(6000),
    finishedAt: new Date(30_000),
    timedOut: false,
    killSnapshot: emptySnapshot(),
    finalSnapshot: GOOD,
  };

  it("says fixture mode uses fakes and carries the verdict", () => {
    const report = renderReport({ ...base, verdict: judge(input()) });
    expect(report).toContain("# ProofShift pull-the-plug test: PASS");
    expect(report).toContain("Fixture mode uses fakes");
    expect(report).toContain("- triage: rules");
    expect(report).toContain("| Ledger intact | PASS |");
    expect(report).toContain("pass --seed 3 to repeat");
  });

  it("omits the fixture notice for a real run and reports FAIL", () => {
    const report = renderReport({ ...base, fixture: false, verdict: judge(input({ issues: 9 })) });
    expect(report).not.toContain("Fixture mode");
    expect(report).toContain("# ProofShift pull-the-plug test: FAIL");
  });
});
