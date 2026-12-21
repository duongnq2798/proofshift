import { describe, expect, it, vi } from "vitest";
import { Budget } from "../src/budget.js";
import { parseConfig, type TargetConfig } from "../src/config.js";
import { runCrew, type CrewDeps, type CrewOptions, type TargetRuntime } from "../src/crew.js";
import { MemoryStore } from "../src/memory-store.js";
import { planAll, planIssues } from "../src/planner.js";
import type { ReconcileDeps } from "../src/reconcile.js";
import { issueKey } from "../src/git.js";
import { assertOneLivePerIssue, runScout, type ScoutDeps } from "../src/scout.js";
import type { SonarIssue } from "../src/sonar.js";
import { transition, type IssueRecord, type IssueState } from "../src/state.js";
import type { LedgerEvent } from "../src/store.js";
import {
  createFakeTriageProvider,
  createTriager,
  MemoryTriageStore,
  type TriageDecision,
} from "../src/triage.js";
import { IssueRun, type IssueRunResult, type WorkflowDeps } from "../src/workflow.js";

const BASE = "b".repeat(40);
const NOW = new Date("2026-12-22T20:00:00Z");

const TARGET: TargetConfig = parseConfig({
  budget_usd: 1,
  targets: [
    {
      name: "timber",
      repo: "owner/timber",
      sonar_project: "owner_timber",
      verify_cpu: ["npm run lint", "cd pkg-a && npm test", "cd pkg-b && npm test"],
      refuse_paths: ["secret/**", "**/*.secret*"],
      issue_filter: { priority_rules: ["typescript:S2871", "typescript:S8786"] },
    },
  ],
}).targets[0]!;

function sonarIssue(key: string, filePath: string, extra: Partial<SonarIssue> = {}): SonarIssue {
  return {
    key,
    rule: "typescript:S1854",
    severity: "MAJOR",
    type: "CODE_SMELL",
    component: `owner_timber:${filePath}`,
    filePath,
    line: 10,
    message: `message of ${key}`,
    status: "OPEN",
    ...extra,
  };
}

function record(key: string, extra: Partial<IssueRecord> = {}): IssueRecord {
  return {
    key,
    target: "timber",
    sonarIssueKey: `AX-${key}`,
    rule: "typescript:S1854",
    severity: "MAJOR",
    filePath: "pkg-a/src/a.ts",
    line: 10,
    baseSha: BASE,
    state: "QUEUED",
    attempt: 0,
    tirionSessionId: `ps-${key}`,
    branch: `proofshift/${key}`,
    history: [],
    ...extra,
  };
}

/** Throws on any use: a test that must not touch git, GitHub, Sonar or Tirion hands this out. */
function forbidden<T extends object>(label: string): T {
  return new Proxy({} as T, {
    get(_target, name) {
      throw new Error(`${label}.${String(name)} must not be called`);
    },
  });
}

/** A PR the crew closed: its branch and the comment it left. */
interface ClosedPr {
  branch: string;
  comment: string;
}

function scoutDeps(issues: SonarIssue[], store: MemoryStore, events: LedgerEvent[], closed: ClosedPr[] = []): ScoutDeps {
  return {
    target: TARGET,
    sonar: { searchIssues: () => Promise.resolve(issues) },
    git: { baseSha: () => Promise.resolve(BASE), blobSha: (_sha, file) => Promise.resolve(`blob-${file}`) },
    store,
    ledger: { append: (event) => Promise.resolve(void events.push(event)) },
    closePr: (branch, comment) => Promise.resolve(void closed.push({ branch, comment })),
    now: () => NOW,
  };
}

// ----------------------------------------------------------------- Scout

describe("Scout", () => {
  it("creates QUEUED records only for new keys and leaves known ones alone", async () => {
    const store = new MemoryStore();
    const events: LedgerEvent[] = [];
    const issues = [sonarIssue("A", "pkg-a/src/a.ts"), sonarIssue("B", "pkg-a/src/b.ts")];

    const first = await runScout(scoutDeps(issues, store, events));
    expect(first.queued).toHaveLength(2);
    expect(first.queued.every((item) => item.state === "QUEUED" && item.attempt === 0)).toBe(true);
    const [one] = first.queued;
    expect(one?.tirionSessionId).toBe(`ps-${one?.key}`);
    expect(one?.branch).toBe(`proofshift/${one?.key}`);
    expect(one?.baseSha).toBe(BASE);

    // Someone moved the first record on; the second scan must not reset it.
    const advanced = transition(one!, "WORKTREE_READY", "ready", NOW);
    await store.save(advanced);
    const second = await runScout(scoutDeps([...issues, sonarIssue("C", "pkg-a/src/c.ts")], store, events));
    expect(second.queued).toHaveLength(1);
    expect(second.known).toBe(2);
    expect((await store.load(one!.key))?.state).toBe("WORKTREE_READY");
    expect(await store.list()).toHaveLength(3);
  });

  it("records refuse_paths issues as REFUSED with that reason, never as QUEUED", async () => {
    const store = new MemoryStore();
    const events: LedgerEvent[] = [];
    const saves = vi.spyOn(store, "save");
    const result = await runScout(
      scoutDeps([sonarIssue("A", "secret/keys.ts"), sonarIssue("B", "pkg-a/x.secret.json")], store, events),
    );
    expect(result.queued).toHaveLength(0);
    expect(result.refused).toHaveLength(2);
    for (const item of result.refused) {
      expect(item.state).toBe("REFUSED");
      expect(item.refusedReason).toBe("refuse_paths");
      expect(item.history[0]).toMatchObject({ from: "QUEUED", to: "REFUSED" });
    }
    expect(saves).toHaveBeenCalledTimes(2); // one atomic write per record
    expect(events.filter((event) => event.to === "REFUSED")).toHaveLength(2);
  });

  it("skips issues whose file is missing at the base commit", async () => {
    const store = new MemoryStore();
    const deps = scoutDeps([sonarIssue("A", "gone.ts")], store, []);
    deps.git.blobSha = () => Promise.reject(new Error("bad object"));
    const result = await runScout(deps);
    expect(result.unresolved).toBe(1);
    expect(await store.list()).toHaveLength(0);
  });
});

describe("Scout: one live record per Sonar issue", () => {
  const FILE = "pkg-a/src/a.ts";
  const [issue] = [sonarIssue("A", FILE)];

  async function firstScan(store: MemoryStore): Promise<IssueRecord> {
    const [queued] = (await runScout(scoutDeps([issue!], store, []))).queued;
    return queued!;
  }

  /** The file changed since the first scan, so the same issue maps to a new key. */
  function changedFile(store: MemoryStore, events: LedgerEvent[], closed: ClosedPr[]): ScoutDeps {
    const deps = scoutDeps([issue!], store, events, closed);
    deps.git.blobSha = () => Promise.resolve("blob-after-the-first-merge");
    return deps;
  }

  it("retires the older record when the file changed, closes its PR with a comment and keeps the branch", async () => {
    const store = new MemoryStore();
    const old = await firstScan(store);
    await store.save({ ...old, state: "PR_OPEN", prNumber: 4, headSha: "h".repeat(40) });
    const [events, closed]: [LedgerEvent[], ClosedPr[]] = [[], []];

    const result = await runScout(changedFile(store, events, closed));

    const fresh = result.queued[0]!;
    expect(fresh.key).not.toBe(old.key);
    const reason = `superseded by ${fresh.key} (file changed since it was queued)`;
    expect(await store.load(old.key)).toMatchObject({ state: "REFUSED", refusedReason: reason, prNumber: 4 });
    expect(await store.load(fresh.key)).toMatchObject({ state: "QUEUED" });
    expect(closed).toEqual([{ branch: old.branch, comment: `${reason} — ProofShift` }]);
    expect(events.filter((event) => event.kind === "superseded")).toEqual([
      expect.objectContaining({ agent: "scout", key: old.key, detail: reason }),
    ]);
    expect(events.some((event) => event.key === old.key && event.kind === "transition" && event.to === "REFUSED")).toBe(true);
    expect(result.superseded.map((item) => item.key)).toEqual([old.key]);
    expect(result.violations).toEqual([]);
    expect(await assertOneLivePerIssue(store)).toEqual([]);
    expect(events.find((event) => event.kind === "scan")?.detail).toContain("1 superseded");
  });

  it("does not call GitHub for an older record that never left the queue", async () => {
    const store = new MemoryStore();
    const old = await firstScan(store);
    const closed: ClosedPr[] = [];
    await runScout(changedFile(store, [], closed));
    expect((await store.load(old.key))?.state).toBe("REFUSED");
    expect(closed).toEqual([]);
  });

  it("retires an older unfinished record when the issue's current key is already MERGED", async () => {
    const store = new MemoryStore();
    const current = issueKey("A", FILE, `blob-${FILE}`);
    await store.save(record(current, { sonarIssueKey: "A", filePath: FILE, state: "MERGED", prNumber: 12 }));
    await store.save(record("stale00001", { sonarIssueKey: "A", filePath: FILE, state: "GATE_PASSED", prNumber: 11 }));
    const closed: ClosedPr[] = [];
    const result = await runScout(scoutDeps([issue!], store, [], closed));
    expect(result.known).toBe(1);
    expect((await store.load("stale00001"))?.refusedReason).toBe(`superseded by ${current} (file changed since it was queued)`);
    expect(closed.map((item) => item.branch)).toEqual(["proofshift/stale00001"]);
  });

  it("leaves a known, unchanged record and other issues' records alone", async () => {
    const store = new MemoryStore();
    const only = await firstScan(store);
    await store.save(record("other00001", { sonarIssueKey: "B", state: "PR_OPEN", prNumber: 5 }));
    const closed: ClosedPr[] = [];
    const result = await runScout(scoutDeps([issue!], store, [], closed));
    expect(result.known).toBe(1);
    expect(result.superseded).toEqual([]);
    expect((await store.load(only.key))?.state).toBe("QUEUED");
    expect((await store.load("other00001"))?.state).toBe("PR_OPEN");
    expect(closed).toEqual([]);
  });

  it("keeps the record whose work started last when Sonar no longer lists the issue", async () => {
    const store = new MemoryStore();
    const started = (at: string) => [{ at, from: "QUEUED" as const, to: "WORKTREE_READY" as const, note: "worktree ready" }];
    await store.save(record("older00001", { sonarIssueKey: "Z", state: "GATE_PASSED", prNumber: 13, history: started("2026-12-20T05:05:23.594Z") }));
    await store.save(record("newer00001", { sonarIssueKey: "Z", state: "GATE_PASSED", prNumber: 14, history: started("2026-12-20T05:08:36.882Z") }));
    const closed: ClosedPr[] = [];
    const result = await runScout(scoutDeps([], store, [], closed));
    expect(result.superseded.map((item) => item.key)).toEqual(["older00001"]);
    expect((await store.load("older00001"))?.refusedReason).toBe("superseded by newer00001 (file changed since it was queued)");
    expect((await store.load("newer00001"))?.state).toBe("GATE_PASSED");
    expect(closed.map((item) => item.branch)).toEqual(["proofshift/older00001"]);
  });
});

describe("Scout: does not read a stale analysis", () => {
  const STALE = "a".repeat(40);
  const FILE = "pkg-a/src/a.ts";

  /** SonarQube answers `revisions` in turn (the last one for ever); `log` shows the order of polls, sleeps and the search. */
  function waiting(revisions: (string | undefined)[], store: MemoryStore, events: LedgerEvent[]) {
    const log: string[] = [];
    let polls = 0;
    const deps = scoutDeps([sonarIssue("A", FILE)], store, events);
    const search = deps.sonar.searchIssues;
    deps.sonar = {
      searchIssues: (...args) => {
        log.push("search");
        return search(...args);
      },
    };
    deps.analysis = {
      source: {
        getLatestAnalysisRevision: () => {
          log.push("poll");
          return Promise.resolve(revisions[Math.min(polls++, revisions.length - 1)]);
        },
      },
      pollMs: 20_000,
      timeoutMs: 100_000,
      sleep: (ms) => Promise.resolve(void log.push(`sleep ${ms}`)),
    };
    return { deps, log };
  }

  it("polls until the latest analysis is the tip of the base branch, and only then looks at the issues", async () => {
    const [store, events] = [new MemoryStore(), [] as LedgerEvent[]];
    const { deps, log } = waiting([STALE, STALE, BASE], store, events);
    const result = await runScout(deps);
    expect(log).toEqual(["poll", "sleep 20000", "poll", "sleep 20000", "poll", "search"]);
    expect(result.queued).toHaveLength(1);
    expect(result.deferredFor).toBeUndefined();
    expect(events.map((event) => event.detail).join("\n")).not.toContain("deferred");
  });

  it("scans at once when SonarQube is already at the tip", async () => {
    const { deps, log } = waiting([BASE], new MemoryStore(), []);
    await runScout(deps);
    expect(log).toEqual(["poll", "search"]);
  });

  it("skips the scan and logs why when SonarQube is still behind at the timeout", async () => {
    const [store, events] = [new MemoryStore(), [] as LedgerEvent[]];
    const { deps, log } = waiting([STALE], store, events);
    const result = await runScout(deps);
    expect(log.filter((line) => line === "poll")).toHaveLength(6); // now, then every 20 s up to the 100 s timeout
    expect(log.filter((line) => line.startsWith("sleep"))).toHaveLength(5);
    expect(log).not.toContain("search");
    expect(result).toMatchObject({ queued: [], superseded: [], deferredFor: BASE });
    expect(await store.list()).toEqual([]);
    expect(events).toEqual([
      { ts: NOW.toISOString(), agent: "scout", kind: "scan", detail: `scan deferred: SonarQube has not analysed ${BASE} yet` },
    ]);
  });

  it("treats a project with no analysis at all as behind", async () => {
    const { deps } = waiting([undefined], new MemoryStore(), []);
    expect((await runScout(deps)).deferredFor).toBe(BASE);
  });
});

describe("assertOneLivePerIssue", () => {
  it("names every issue with more than one unfinished record, and ignores finished ones", async () => {
    const store = new MemoryStore();
    await store.save(record("k1", { sonarIssueKey: "A" }));
    await store.save(record("k2", { sonarIssueKey: "A", state: "PR_OPEN" }));
    await store.save(record("k3", { sonarIssueKey: "A", state: "MERGED" }));
    await store.save(record("k4", { sonarIssueKey: "B", state: "REFUSED" }));
    await store.save(record("k5", { sonarIssueKey: "B" }));
    expect(await assertOneLivePerIssue(store)).toEqual(["A: 2 unfinished records (k1, k2)"]);
  });

  it("holds for an empty store", async () => {
    expect(await assertOneLivePerIssue(new MemoryStore())).toEqual([]);
  });
});

// ---------------------------------------------------------------- Triage

function chooseByFile(prompt: string): TriageDecision {
  if (prompt.includes("human.ts")) return { route: "needs_human", reason: "changes a public signature" };
  if (prompt.includes("noise.ts")) return { route: "skip", reason: "false positive" };
  return { route: "fixer", reason: "safe to try" };
}

describe("Triage", () => {
  const triager = createTriager(createFakeTriageProvider(chooseByFile));
  const input = (file: string) => ({
    record: record("k1", { filePath: file }),
    message: "m",
    excerpt: "   1  code",
    verify: TARGET.verify_cpu,
  });

  it("routes a safe change to the fixer", async () => {
    expect(await triager.decide(input("pkg-a/src/a.ts"))).toEqual({ route: "fixer", reason: "safe to try" });
  });

  it("blocks needs_human (approval required, nobody to approve) and keeps the agent's reason", async () => {
    expect(await triager.decide(input("pkg-a/src/human.ts"))).toEqual({
      route: "needs_human",
      reason: "changes a public signature",
    });
  });

  it("routes skip with the agent's reason", async () => {
    expect(await triager.decide(input("pkg-a/src/noise.ts"))).toEqual({ route: "skip", reason: "false positive" });
  });

  it("treats a model that makes no handoff as a refusal, never as a fix", async () => {
    const silent = createFakeTriageProvider();
    const mute = { ...silent, generate: () => Promise.resolve({ content: "I think so" } as never) };
    const decision = await createTriager(mute).decide(input("pkg-a/src/a.ts"));
    expect(decision.route).toBe("skip");
  });
});

// --------------------------------------------------------------- Planner

describe("Planner", () => {
  it("orders by priority rule, then verify items touched, then severity, then file", () => {
    const records = [
      record("late", { filePath: "pkg-a/src/z.ts", severity: "CRITICAL" }),
      record("mild", { filePath: "pkg-a/src/z.ts", severity: "MAJOR" }),
      record("light", { filePath: "docs/readme.ts", severity: "CRITICAL" }), // only the root lint item
      record("prio2", { rule: "typescript:S8786", filePath: "pkg-a/src/y.ts" }),
      record("prio1", { rule: "typescript:S2871", filePath: "pkg-b/src/y.ts", severity: "CRITICAL" }),
      record("early", { filePath: "pkg-a/src/a.ts", severity: "MAJOR" }),
    ];
    expect(planIssues(records, TARGET).map((item) => item.key)).toEqual([
      "prio1",
      "prio2",
      "light",
      "early",
      "mild",
      "late",
    ]);
  });

  it("keeps each target's issues together, in config order", () => {
    const other = { ...TARGET, name: "other" };
    const plan = planAll(
      [record("o1", { target: "other" }), record("t1"), record("o0", { target: "other", filePath: "a/a.ts" })],
      [TARGET, other],
    );
    expect(plan.map((item) => item.key)).toEqual(["t1", "o0", "o1"]);
  });
});

// ------------------------------------------------------------- the night

interface Harness {
  deps: CrewDeps;
  store: MemoryStore;
  triageStore: MemoryTriageStore;
  events: LedgerEvent[];
  order: string[];
  runIssue: ReturnType<typeof vi.fn>;
  sweep: ReturnType<typeof vi.fn>;
  printed: string[];
  closed: ClosedPr[];
}

interface HarnessOptions {
  issues?: SonarIssue[];
  budget?: Budget;
  choose?: (prompt: string) => TriageDecision;
  /** Who decides Triage; the stand-in provider is the same either way. */
  triageMode?: "model" | "rules";
  reconcile?: ReconcileDeps;
  workflowOps?: object;
  /** What a run of one issue does to the record (default: merge it). */
  finish?: (record: IssueRecord, harness: Harness) => Promise<IssueRunResult>;
  shouldStop?: () => boolean;
  measures?: () => Promise<Record<string, string>>;
  qualityGate?: () => Promise<string>;
  preflight?: () => Promise<string | undefined>;
  /** A fake clock and sleep, for `--stay` (the default clock is the real one). */
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

/** Reality: worktrees exist at the base commit with no trailer commit; every PR the crew asks about is merged. */
function reconcileDepsFor(): ReconcileDeps {
  return {
    worktreeRoot: "/wt",
    fs: { exists: () => Promise.resolve(true) },
    git: {
      headSha: () => Promise.resolve(BASE),
      isDirty: () => Promise.resolve(false),
      findCommitWithTrailer: () => Promise.resolve(undefined),
      findRemoteBranch: () => Promise.resolve(undefined),
    },
    gh: { findPrByHead: () => Promise.resolve({ number: 7, headRefOid: "h".repeat(40), state: "MERGED", url: "u" }) },
    sonar: { getPullRequestAnalysis: () => Promise.resolve(undefined) },
    warn: () => undefined,
  };
}

function harness(store: MemoryStore, options: HarnessOptions = {}): Harness {
  const events: LedgerEvent[] = [];
  const order: string[] = [];
  const printed: string[] = [];
  const closed: ClosedPr[] = [];
  const triageStore = new MemoryTriageStore();
  const issues = options.issues ?? [];
  const runtime: TargetRuntime = {
    target: TARGET,
    scout: scoutDeps(issues, store, events, closed),
    triageContext: (item) => Promise.resolve({ message: `m ${item.key}`, excerpt: "   1  code" }),
    reconcile: options.reconcile ?? reconcileDepsFor(),
    workflow: { ops: options.workflowOps ?? forbidden("ops") } as unknown as WorkflowDeps,
    ...(options.measures === undefined ? {} : { measures: options.measures }),
    ...(options.qualityGate === undefined ? {} : { qualityGate: options.qualityGate }),
  };
  const built = {} as Harness;
  const defaultFinish = async (item: IssueRecord): Promise<IssueRunResult> => {
    const merged = { ...item, state: "MERGED" as IssueState };
    await store.save(merged);
    return { record: merged, status: "succeeded", resumed: false };
  };
  const runIssue = vi.fn(async (item: IssueRecord) => {
    order.push(`run ${item.key}`);
    return (options.finish ?? defaultFinish)(item, built);
  });
  const sweep = vi.fn(() => {
    order.push("sweep");
    return Promise.resolve([]);
  });
  const deps: CrewDeps = {
    targets: [runtime],
    store,
    triageStore,
    triager: createTriager((options.budget ?? new Budget(1)).wrap(createFakeTriageProvider(options.choose)), options.triageMode),
    budget: options.budget ?? new Budget(1),
    ledger: {
      append: (event) => {
        events.push(event);
        if (event.kind === "reconcile") order.push(`reconcile ${event.key}`);
        return Promise.resolve();
      },
    },
    print: (line) => void printed.push(line),
    now: options.now ?? (() => new Date()),
    shouldStop: options.shouldStop ?? (() => false),
    sweep,
    runIssue,
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.preflight === undefined ? {} : { preflight: options.preflight }),
  };
  return Object.assign(built, { deps, store, triageStore, events, order, runIssue, sweep, printed, closed });
}

const NIGHT: CrewOptions = { hours: 1 };

describe("the night loop", () => {
  it("scouts, triages, plans and runs the issues one at a time until the backlog is empty", async () => {
    const store = new MemoryStore();
    const h = harness(store, {
      issues: [
        sonarIssue("A", "pkg-a/src/a.ts"),
        sonarIssue("B", "pkg-a/src/human.ts"),
        sonarIssue("C", "pkg-a/src/noise.ts"),
        sonarIssue("D", "secret/k.ts"),
      ],
      choose: chooseByFile,
    });
    const summary = await runCrew(h.deps, NIGHT);

    expect(summary.stopReason).toBe("backlog-empty");
    expect(summary.issuesRun).toBe(1);
    const byFile = new Map((await store.list()).map((item) => [item.filePath, item]));
    expect(byFile.get("pkg-a/src/a.ts")?.state).toBe("MERGED");
    expect(byFile.get("pkg-a/src/human.ts")).toMatchObject({
      state: "REFUSED",
      refusedReason: "needs_human: changes a public signature",
    });
    expect(byFile.get("pkg-a/src/noise.ts")).toMatchObject({ state: "REFUSED", refusedReason: "skip: false positive" });
    expect(byFile.get("secret/k.ts")?.refusedReason).toBe("refuse_paths");
    expect(h.events.some((event) => event.kind === "finished")).toBe(true);
  });

  it("stops picking issues when the budget is spent, finishes the one in flight and logs budget_exhausted", async () => {
    const store = new MemoryStore();
    const budget = new Budget(0.05);
    const h = harness(store, {
      budget,
      issues: ["a", "b", "c"].map((name) => sonarIssue(name.toUpperCase(), `pkg-a/src/${name}.ts`)),
      finish: async (item) => {
        budget.addTirionMicros(60_000); // $0.06, over the $0.05 ceiling
        const merged = { ...item, state: "MERGED" as IssueState };
        await store.save(merged);
        return { record: merged, status: "succeeded", resumed: false };
      },
    });
    const summary = await runCrew(h.deps, NIGHT);

    expect(summary.stopReason).toBe("budget");
    expect(h.runIssue).toHaveBeenCalledTimes(1);
    const exhausted = h.events.filter((event) => event.kind === "budget_exhausted");
    expect(exhausted).toHaveLength(1);
    expect(exhausted[0]?.detail).toContain("$0.06 of $0.05");
    expect((await store.list()).filter((item) => item.state === "QUEUED")).toHaveLength(2);
  });

  it("counts Tirion spend that arrives through ledger events", () => {
    const budget = new Budget(1, 200_000);
    budget.observe({ ts: "t", agent: "fixer", kind: "tirion", detail: "class=ok exit=0 usdMicros=300000" });
    budget.observe({ ts: "t", agent: "fixer", kind: "verify", detail: "usdMicros=999999999" });
    expect(budget.spentUsd()).toBeCloseTo(0.5);
    expect(budget.exhausted()).toBe(false);
    budget.addTirionMicros(500_000);
    expect(budget.exhausted()).toBe(true);
  });

  it("reconciles unfinished records before any new work, and skips finished ones with a log line", async () => {
    const store = new MemoryStore();
    await store.save(record("hung", { state: "TIRION_RUNNING", attempt: 0 }));
    await store.save(record("done", { state: "MERGED" }));
    const h = harness(store, { issues: [sonarIssue("N", "pkg-a/src/new.ts")] });
    const summary = await runCrew(h.deps, NIGHT);

    expect(summary.issuesRun).toBe(2);
    const first = h.order.slice(0, 5);
    expect(first[0]).toBe("sweep");
    expect(first.slice(1, 3).sort()).toEqual(["reconcile done", "reconcile hung"]);
    expect(h.order.indexOf("run hung")).toBe(3);
    const newKey = (await store.list()).find((item) => item.sonarIssueKey === "N")?.key;
    expect(h.order.indexOf(`run ${newKey}`)).toBeGreaterThan(h.order.indexOf("run hung"));
    const reconciled = h.events.filter((event) => event.kind === "reconcile");
    expect(reconciled.find((event) => event.key === "done")?.detail).toBe(
      "skipped (already done, verified on remote)",
    );
    expect(reconciled.find((event) => event.key === "hung")?.detail).toContain("resumeTirion");
    expect(h.runIssue.mock.calls.map(([item]) => (item as IssueRecord).key)).not.toContain("done");
  });

  it("logs the target's Sonar measures at the start and at the end of the night", async () => {
    const store = new MemoryStore();
    const measures = vi.fn().mockResolvedValueOnce({ ncloc: "100", bugs: "2" }).mockResolvedValueOnce({ ncloc: "100", bugs: "1" });
    const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], measures });
    await runCrew(h.deps, NIGHT);
    const kinds = h.events.map((event) => event.kind);
    const [start, end] = [kinds.indexOf("measures_start"), kinds.indexOf("measures_end")];
    expect(h.events[start]?.detail).toBe("target=timber ncloc=100 bugs=2");
    expect(h.events[end]?.detail).toBe("target=timber ncloc=100 bugs=1");
    expect(start).toBeLessThan(kinds.indexOf("scan"));
    expect(end).toBeGreaterThan(kinds.indexOf("transition"));
    expect(end).toBeLessThan(kinds.indexOf("finished"));
    expect(kinds.filter((kind) => kind === "measures_start" || kind === "measures_end")).toHaveLength(2);
  });

  it("logs the base branch quality gate with the measures", async () => {
    const store = new MemoryStore();
    const measures = vi.fn().mockResolvedValue({ ncloc: "100" });
    const qualityGate = vi.fn().mockResolvedValueOnce("OK").mockResolvedValueOnce("ERROR");
    const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], measures, qualityGate });
    await runCrew(h.deps, NIGHT);
    const details = (kind: string): (string | undefined)[] => h.events.filter((event) => event.kind === kind).map((event) => event.detail);
    expect(details("measures_start")).toEqual(["target=timber ncloc=100 quality_gate=OK"]);
    expect(details("measures_end")).toEqual(["target=timber ncloc=100 quality_gate=ERROR"]);
  });

  it("logs an error, and still the measures with quality_gate=unknown, when the gate cannot be read", async () => {
    const store = new MemoryStore();
    const measures = vi.fn().mockResolvedValue({ ncloc: "100" });
    const qualityGate = vi.fn().mockRejectedValue(new Error("HTTP 503"));
    const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], measures, qualityGate });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary.issuesRun).toBe(1);
    expect(h.events.filter((event) => event.kind === "measures_start").map((event) => event.detail)).toEqual(["target=timber ncloc=100 quality_gate=unknown"]);
    const errors = h.events.filter((event) => event.kind === "error").map((event) => event.detail);
    expect(errors).toEqual(["measures_start timber quality_gate: HTTP 503", "measures_end timber quality_gate: HTTP 503"]);
  });

  it("logs an error, and carries on, when Sonar cannot give the measures", async () => {
    const store = new MemoryStore();
    const measures = vi.fn().mockRejectedValue(new Error("HTTP 503"));
    const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], measures });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary.issuesRun).toBe(1);
    const errors = h.events.filter((event) => event.kind === "error").map((event) => event.detail);
    expect(errors).toEqual(["measures_start timber: HTTP 503", "measures_end timber: HTTP 503"]);
  });

  it("writes the tokens Triage used into its ledger event", async () => {
    const store = new MemoryStore();
    const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")] });
    await runCrew(h.deps, NIGHT);
    const triage = h.events.find((event) => event.kind === "triage");
    expect(triage?.detail).toMatch(/^route=fixer usdMicros=\d+ tokens=\d+ reason=/);
  });

  it("writes 0 tokens, 0 cost and mode=rules for a rule-based decision, even though the stand-in provider metered tokens", async () => {
    const store = new MemoryStore();
    const budget = new Budget(1);
    const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], triageMode: "rules", budget });
    await runCrew(h.deps, NIGHT);
    const triage = h.events.find((event) => event.kind === "triage");
    expect(budget.omegaTokens()).toBeGreaterThan(0);
    expect(triage?.detail).toBe("route=fixer mode=rules usdMicros=0 tokens=0 reason=fake triage: safe to try");
    expect(triage?.mode).toBe("rules");
  });

  it("notes the estimate for Tirion runs of unknown cost when the budget runs out", async () => {
    const store = new MemoryStore();
    const budget = new Budget(0.2);
    const h = harness(store, {
      budget,
      issues: ["a", "b"].map((name) => sonarIssue(name.toUpperCase(), `pkg-a/src/${name}.ts`)),
      finish: async (item) => {
        budget.observe({ ts: "t", agent: "fixer", kind: "tirion", detail: "class=ok exit=0 usdMicros=unknown (the budget counts $0.25 for this run)" });
        const merged = { ...item, state: "MERGED" as IssueState };
        await store.save(merged);
        return { record: merged, status: "succeeded", resumed: false };
      },
    });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary.stopReason).toBe("budget");
    expect(h.runIssue).toHaveBeenCalledTimes(1);
    const detail = h.events.find((event) => event.kind === "budget_exhausted")?.detail ?? "";
    expect(detail).toBe(
      "spent $0.25 of $0.20 (includes 1 Tirion run(s) of unknown cost, estimated at $0.25 each); no new issues will start",
    );
  });

  it("triages a queued record without a decision before the first issue runs, and runs it first on priority", async () => {
    const store = new MemoryStore();
    const older = ["old1", "old2"].map((key) => record(key, { sonarIssueKey: `AX-${key}` }));
    const fresh = record("fresh", { sonarIssueKey: "AX-fresh", rule: "typescript:S2871", filePath: "pkg-a/src/f.ts" });
    for (const item of [...older, fresh]) await store.save(item);
    let triagedAtFirstRun: string[] | undefined;
    const h = harness(store, {
      finish: async (item, self) => {
        triagedAtFirstRun ??= self.events.filter((event) => event.kind === "triage").map((event) => event.key ?? "");
        const merged = { ...item, state: "MERGED" as IssueState };
        await store.save(merged);
        return { record: merged, status: "succeeded", resumed: false };
      },
    });
    for (const item of older) await h.triageStore.save(item.key, { route: "fixer", reason: "saved earlier" });

    await runCrew(h.deps, NIGHT);

    expect(triagedAtFirstRun).toEqual(["fresh"]);
    expect(h.order.filter((line) => line.startsWith("run "))).toEqual(["run fresh", "run old1", "run old2"]);
    const triaged = h.events.filter((event) => event.kind === "triage").map((event) => event.key);
    expect(triaged).toEqual(["fresh"]); // the saved decisions are reused, not asked again
  });

  it("runs an unfinished record before it triages anything", async () => {
    const store = new MemoryStore();
    await store.save(record("hung", { state: "TIRION_RUNNING", attempt: 0, sonarIssueKey: "AX-hung" }));
    await store.save(record("fresh", { sonarIssueKey: "AX-fresh", filePath: "pkg-a/src/f.ts" }));
    let triagedAtFirstRun: number | undefined;
    const h = harness(store, {
      finish: async (item, self) => {
        triagedAtFirstRun ??= self.events.filter((event) => event.kind === "triage").length;
        const merged = { ...item, state: "MERGED" as IssueState };
        await store.save(merged);
        return { record: merged, status: "succeeded", resumed: false };
      },
    });

    await runCrew(h.deps, NIGHT);

    expect(h.order.filter((line) => line.startsWith("run "))).toEqual(["run hung", "run fresh"]);
    expect(triagedAtFirstRun).toBe(0);
    expect(h.events.filter((event) => event.kind === "triage").map((event) => event.key)).toEqual(["fresh"]);
  });

  it("triages nothing when the crew starts with the budget already spent", async () => {
    const store = new MemoryStore();
    await store.save(record("fresh", { sonarIssueKey: "AX-fresh" }));
    const budget = new Budget(0.05);
    budget.addTirionMicros(60_000);
    const h = harness(store, { budget });

    const summary = await runCrew(h.deps, NIGHT);

    expect(summary.stopReason).toBe("budget");
    expect(h.events.filter((event) => event.kind === "triage")).toEqual([]);
    expect(h.runIssue).not.toHaveBeenCalled();
  });

  it("honours --max-issues", async () => {
    const store = new MemoryStore();
    const h = harness(store, { issues: ["a", "b", "c"].map((n) => sonarIssue(n, `pkg-a/src/${n}.ts`)) });
    const summary = await runCrew(h.deps, { ...NIGHT, maxIssues: 2 });
    expect(summary.stopReason).toBe("max-issues");
    expect(h.runIssue).toHaveBeenCalledTimes(2);
  });

  describe("--stay", () => {
    const MINUTE = 60_000;
    const START = NOW.getTime();

    /** A clock that only the fake sleep moves, so a night of idling takes no time. */
    function fakeClock(onSleep: (time: number) => void = () => undefined) {
      let time = START;
      const sleeps: number[] = [];
      return {
        sleeps,
        now: () => new Date(time),
        sleep: (ms: number) => {
          sleeps.push(ms);
          time += ms;
          onSleep(time);
          return Promise.resolve();
        },
      };
    }

    it("idles until the next scout, runs the issue it finds and stops at the deadline", async () => {
      const issues: SonarIssue[] = [];
      const clock = fakeClock((time) => {
        if (time >= START + 30 * MINUTE && issues.length === 0) issues.push(sonarIssue("B", "pkg-a/src/b.ts"));
      });
      const h = harness(new MemoryStore(), { issues, now: clock.now, sleep: clock.sleep });
      const summary = await runCrew(h.deps, { hours: 2, stay: true });

      expect(summary).toMatchObject({ stopReason: "deadline", issuesRun: 1 });
      expect(h.order).toContain("run " + h.runIssue.mock.calls[0]?.[0].key);
      const kinds = h.events.map((event) => event.kind);
      expect(kinds.indexOf("idle")).toBeLessThan(kinds.indexOf("idle_end"));
      expect(kinds.indexOf("idle_end")).toBeLessThan(kinds.indexOf("triage"));
      expect(h.events.find((event) => event.kind === "idle")).toMatchObject({
        agent: "crew",
        detail: "backlog empty; next scout at 2026-12-22T20:30:00.000Z",
      });
      expect(h.events.find((event) => event.kind === "idle_end")).toMatchObject({ agent: "crew", detail: "idle 30m00s" });
      expect(h.events.at(-1)).toMatchObject({ kind: "finished" });
      expect(h.events.at(-1)?.detail).toContain("deadline after 2h00m");
      // Each wait is cut into short sleeps, so a signal is seen within seconds; the deadline is never passed.
      expect(Math.max(...clock.sleeps)).toBeLessThanOrEqual(5000);
      expect(clock.now().getTime()).toBe(START + 2 * 60 * MINUTE);
    });

    it("does not busy-loop: a rescout that finds nothing idles until the next one", async () => {
      const clock = fakeClock();
      const h = harness(new MemoryStore(), { now: clock.now, sleep: clock.sleep });
      await runCrew(h.deps, { hours: 2, stay: true });
      expect(h.events.filter((event) => event.kind === "idle")).toHaveLength(4);
      expect(h.events.filter((event) => event.kind === "idle_end")).toHaveLength(4);
    });

    it("stops with `signal` and logs shutdown when a signal arrives during an idle wait", async () => {
      let stop = false;
      const clock = fakeClock();
      const h = harness(new MemoryStore(), {
        now: clock.now,
        shouldStop: () => stop,
        sleep: (ms) => {
          stop = true;
          return clock.sleep(ms);
        },
      });
      const summary = await runCrew(h.deps, { hours: 2, stay: true });
      expect(summary.stopReason).toBe("signal");
      expect(clock.sleeps).toHaveLength(1);
      expect(h.events.filter((event) => event.kind === "shutdown")).toHaveLength(1);
      expect(h.events.some((event) => event.kind === "idle_end")).toBe(true);
      expect(h.events.some((event) => event.kind === "finished")).toBe(false);
    });

    it("without --stay an empty backlog still ends the run and never sleeps", async () => {
      const clock = fakeClock();
      const h = harness(new MemoryStore(), { now: clock.now, sleep: clock.sleep });
      const summary = await runCrew(h.deps, { hours: 2 });
      expect(summary.stopReason).toBe("backlog-empty");
      expect(clock.sleeps).toHaveLength(0);
      expect(h.events.some((event) => event.kind === "idle")).toBe(false);
    });
  });

  it("writes a shutdown event and picks no new work after a signal", async () => {
    const store = new MemoryStore();
    let stop = false;
    const h = harness(store, {
      issues: ["a", "b"].map((n) => sonarIssue(n, `pkg-a/src/${n}.ts`)),
      shouldStop: () => stop,
      finish: async (item) => {
        stop = true; // SIGTERM arrives while the first issue is in flight
        const merged = { ...item, state: "MERGED" as IssueState };
        await store.save(merged);
        return { record: merged, status: "succeeded", resumed: false };
      },
    });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary.stopReason).toBe("signal");
    expect(h.runIssue).toHaveBeenCalledTimes(1);
    expect(h.events.filter((event) => event.kind === "shutdown")).toHaveLength(1);
  });

  it("does not retry an issue whose workflow keeps failing", async () => {
    const store = new MemoryStore();
    const h = harness(store, {
      issues: [sonarIssue("A", "pkg-a/src/a.ts")],
      finish: (item) => Promise.reject(new Error(`boom ${item.key}`)),
    });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary.stopReason).toBe("backlog-empty");
    expect(h.runIssue).toHaveBeenCalledTimes(2);
    expect(h.events.filter((event) => event.kind === "error")).toHaveLength(2);
  });

  describe("a workflow that fails half-way", () => {
    const pendingAfterFailure = (store: MemoryStore) => async (item: IssueRecord): Promise<IssueRunResult> => {
      const pending = { ...item, state: "SONAR_PENDING" as IssueState };
      await store.save(pending);
      return { record: pending, status: "failed", resumed: false, error: "fetch failed" };
    };

    it("says why in the error line: the message of the step that failed", async () => {
      const store = new MemoryStore();
      const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], finish: pendingAfterFailure(store) });
      await runCrew(h.deps, NIGHT);
      const errors = h.events.filter((event) => event.kind === "error").map((event) => event.detail);
      expect(errors[0]).toBe("workflow failed in SONAR_PENDING: fetch failed; the next run resumes it");
    });

    it("keeps the old line when the run has no error message", async () => {
      const store = new MemoryStore();
      const h = harness(store, {
        issues: [sonarIssue("A", "pkg-a/src/a.ts")],
        finish: async (item) => {
          const pending = { ...item, state: "SONAR_PENDING" as IssueState };
          await store.save(pending);
          return { record: pending, status: "failed", resumed: false };
        },
      });
      await runCrew(h.deps, NIGHT);
      expect(h.events.find((event) => event.kind === "error")?.detail).toBe("workflow failed in SONAR_PENDING; the next run resumes it");
    });

    it("resumes an unfinished record in the same process, after the next scout", async () => {
      const store = new MemoryStore();
      const scoutsAtRun: number[] = [];
      const h = harness(store, {
        issues: [sonarIssue("A", "pkg-a/src/a.ts")],
        finish: async (item, self) => {
          scoutsAtRun.push(self.events.filter((event) => event.agent === "scout").length);
          if (scoutsAtRun.length === 1) return pendingAfterFailure(store)(item);
          const merged = { ...item, state: "MERGED" as IssueState };
          await store.save(merged);
          return { record: merged, status: "succeeded", resumed: true };
        },
      });
      const summary = await runCrew(h.deps, NIGHT);
      expect(summary.stopReason).toBe("backlog-empty");
      const keys = h.runIssue.mock.calls.map(([item]) => (item as IssueRecord).key);
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
      expect(scoutsAtRun[1]).toBeGreaterThan(scoutsAtRun[0]!);
      expect((await store.load(keys[0]!))?.state).toBe("MERGED");
    });

    it("gives up on a record that keeps failing: two failures, then it is left for the next start", async () => {
      const store = new MemoryStore();
      const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], finish: pendingAfterFailure(store) });
      const summary = await runCrew(h.deps, NIGHT);
      expect(summary.stopReason).toBe("backlog-empty");
      expect(h.runIssue).toHaveBeenCalledTimes(2);
      expect(h.events.filter((event) => event.kind === "error")).toHaveLength(2);
    });

    it("does not start the next issue when a resumed record finds Tirion down", async () => {
      const store = new MemoryStore();
      let calls = 0;
      const h = harness(store, {
        issues: ["a", "b"].map((n) => sonarIssue(n, `pkg-a/src/${n}.ts`)),
        finish: (item) =>
          ++calls === 1
            ? pendingAfterFailure(store)(item)
            : Promise.resolve({ record: item, status: "succeeded", resumed: true, infrastructure: "Tirion could not be started: spawn tirion ENOENT" }),
      });
      // A scout is due before every pick, so the first record is resumed before the second issue is planned.
      const summary = await runCrew(h.deps, { ...NIGHT, scoutIntervalMs: 0 });
      expect(summary.stopReason).toBe("infrastructure");
      expect(h.runIssue).toHaveBeenCalledTimes(2);
    });
  });

  it("stops before any scout, triage, sweep or record change when the preflight fails", async () => {
    const store = new MemoryStore();
    await store.save(record("old", { state: "WORKTREE_READY" }));
    const h = harness(store, {
      issues: [sonarIssue("A", "pkg-a/src/a.ts")],
      preflight: () => Promise.resolve("tirion was not found on PATH"),
    });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary).toMatchObject({ stopReason: "preflight", issuesRun: 0 });
    expect(h.sweep).not.toHaveBeenCalled();
    expect(h.runIssue).not.toHaveBeenCalled();
    expect((await store.list()).map((item) => item.key)).toEqual(["old"]);
    expect((await store.load("old"))?.state).toBe("WORKTREE_READY");
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ agent: "crew", kind: "preflight", detail: "tirion not runnable: tirion was not found on PATH" });
  });

  it("goes on when the preflight passes", async () => {
    const store = new MemoryStore();
    const preflight = vi.fn(() => Promise.resolve(undefined));
    const h = harness(store, { issues: [sonarIssue("A", "pkg-a/src/a.ts")], preflight });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary).toMatchObject({ stopReason: "backlog-empty", issuesRun: 1 });
    expect(preflight).toHaveBeenCalledOnce();
    expect(h.events.some((event) => event.kind === "preflight")).toBe(false);
  });

  it("only warns about a failed preflight in a dry run, and still plans", async () => {
    const store = new MemoryStore();
    const h = harness(store, {
      issues: [sonarIssue("A", "pkg-a/src/a.ts")],
      preflight: () => Promise.resolve("exit code 2"),
      reconcile: forbidden("reconcile"),
    });
    const summary = await runCrew(h.deps, { ...NIGHT, dryRun: true });
    expect(summary.stopReason).toBe("dry-run");
    expect(summary.plan).toHaveLength(1);
    expect(h.printed[0]).toBe("warning: preflight: tirion not runnable: exit code 2");
  });

  it("stops like a spend cap when Tirion could not be started: no new work, no issue counted", async () => {
    const store = new MemoryStore();
    const h = harness(store, {
      issues: ["a", "b"].map((n) => sonarIssue(n, `pkg-a/src/${n}.ts`)),
      finish: (item) => Promise.resolve({ record: item, status: "succeeded", resumed: false, infrastructure: "Tirion could not be started: spawn tirion ENOENT" }),
    });
    const summary = await runCrew(h.deps, NIGHT);
    expect(summary).toMatchObject({ stopReason: "infrastructure", issuesRun: 0 });
    expect(h.runIssue).toHaveBeenCalledOnce();
    expect(h.events.filter((event) => event.kind === "infrastructure")).toHaveLength(1);
    expect(h.events.some((event) => event.kind === "error")).toBe(false);
  });

  it("--dry-run runs Scout, Triage and Planner and touches no git, Tirion or workflow code", async () => {
    const store = new MemoryStore();
    const h = harness(store, {
      issues: [
        sonarIssue("A", "pkg-a/src/a.ts", { rule: "typescript:S2871" }),
        sonarIssue("B", "pkg-a/src/b.ts"),
        sonarIssue("C", "pkg-a/src/human.ts"),
      ],
      choose: chooseByFile,
      reconcile: forbidden("reconcile"),
    });
    const summary = await runCrew(h.deps, { ...NIGHT, dryRun: true });

    expect(summary.stopReason).toBe("dry-run");
    expect(h.sweep).not.toHaveBeenCalled();
    expect(h.runIssue).not.toHaveBeenCalled();
    expect(summary.plan.map((item) => item.sonarIssueKey)).toEqual(["A", "B"]); // S2871 first
    expect(h.printed[0]).toBe("dry run: 2 issue(s) planned, 1 refused");
    expect(h.printed.some((line) => line.includes("1. ") && line.includes("S2871"))).toBe(true);
    expect(h.printed.some((line) => line.includes("needs_human: changes a public signature"))).toBe(true);
  });
});

// ----------------------------------------------- the clean-up of the second run

describe("the next start after the second real run (P12b)", () => {
  const FILE = "pkg-a/src/tirion.ts";
  const started = (at: string) => [{ at, from: "QUEUED" as const, to: "WORKTREE_READY" as const, note: "worktree ready" }];
  /** Only the issue AaKNsjaBPz3OZibHMZB4 is still open in SonarQube; ...B3 was fixed by the merged PR #12. */
  const OPEN_ISSUE = "AaKNsjaBPz3OZibHMZB4";
  const CURRENT = issueKey(OPEN_ISSUE, FILE, `blob-${FILE}`);

  function openPr(): ReconcileDeps {
    return {
      ...reconcileDepsFor(),
      gh: { findPrByHead: () => Promise.resolve({ number: 1, headRefOid: "h".repeat(40), state: "OPEN", url: "u" }) },
    };
  }

  it("retires #11 (resolved upstream) and the older of #13 / #14 (superseded), keeps the newest, and keeps every branch", async () => {
    const store = new MemoryStore();
    const gated = { state: "GATE_PASSED" as const, filePath: FILE, headSha: "h".repeat(40) };
    await store.save(record("83598897e4", { ...gated, sonarIssueKey: "AaKNsjaBPz3OZibHMZB3", prNumber: 11, history: started("2026-12-20T05:01:33.245Z") }));
    await store.save(record("d54bedba6f", { ...gated, sonarIssueKey: OPEN_ISSUE, prNumber: 13, history: started("2026-12-20T05:05:23.594Z") }));
    await store.save(record(CURRENT, { ...gated, sonarIssueKey: OPEN_ISSUE, prNumber: 14, history: started("2026-12-20T05:08:36.882Z") }));
    await store.save(record("0cafe00012", { state: "MERGED", sonarIssueKey: "AaKNsjaBPz3OZibHMZB5", prNumber: 12 }));
    const reconcile = openPr();
    const closed: ClosedPr[] = [];

    const h = harness(store, {
      issues: [sonarIssue(OPEN_ISSUE, FILE)],
      reconcile,
      finish: async (item, built) => {
        // The workflow's first step, for real: it asks SonarQube whether the issue is still open.
        const ops = {
          isSonarIssueOpen: (candidate: IssueRecord) => Promise.resolve(candidate.sonarIssueKey === OPEN_ISSUE),
          closePr: (branch: string, comment: string) => Promise.resolve(void closed.push({ branch, comment })),
        };
        const deps = { target: TARGET, ops, store, ledger: built.deps.ledger, reconcile, now: () => NOW };
        const run = new IssueRun(item, deps as unknown as WorkflowDeps);
        await run.prepare();
        return { record: run.record, status: "succeeded", resumed: false };
      },
    });
    await runCrew(h.deps, NIGHT);

    const states = Object.fromEntries((await store.list()).map((item) => [item.key, item.state]));
    expect(states).toEqual({ "83598897e4": "REFUSED", d54bedba6f: "REFUSED", [CURRENT]: "GATE_PASSED", "0cafe00012": "MERGED" });
    expect((await store.load("83598897e4"))?.refusedReason).toBe("resolved upstream: no longer open in SonarQube");
    expect((await store.load("d54bedba6f"))?.refusedReason).toBe(`superseded by ${CURRENT} (file changed since it was queued)`);
    expect(await assertOneLivePerIssue(store)).toEqual([]);

    const comments = [...h.closed, ...closed].map((item) => [item.branch, item.comment]);
    expect(comments).toEqual(
      expect.arrayContaining([
        ["proofshift/d54bedba6f", `superseded by ${CURRENT} (file changed since it was queued) — ProofShift`],
        ["proofshift/83598897e4", "resolved upstream: no longer open in SonarQube — ProofShift"],
      ]),
    );
    expect(comments).toHaveLength(2); // #14's PR stays open
    expect(h.events.filter((event) => event.kind === "superseded").map((event) => event.key).sort()).toEqual(["83598897e4", "d54bedba6f"]);
  });
});
