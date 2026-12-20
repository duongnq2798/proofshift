import { describe, expect, it, vi } from "vitest";
import { Budget } from "../src/budget.js";
import { parseConfig, type TargetConfig } from "../src/config.js";
import { runCrew, type CrewDeps, type CrewOptions, type TargetRuntime } from "../src/crew.js";
import { MemoryStore } from "../src/memory-store.js";
import { planAll, planIssues } from "../src/planner.js";
import type { ReconcileDeps } from "../src/reconcile.js";
import { runScout, type ScoutDeps } from "../src/scout.js";
import type { SonarIssue } from "../src/sonar.js";
import { transition, type IssueRecord, type IssueState } from "../src/state.js";
import type { LedgerEvent } from "../src/store.js";
import {
  createFakeTriageProvider,
  createTriager,
  MemoryTriageStore,
  type TriageDecision,
} from "../src/triage.js";
import type { IssueRunResult, WorkflowDeps } from "../src/workflow.js";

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

function scoutDeps(issues: SonarIssue[], store: MemoryStore, events: LedgerEvent[]): ScoutDeps {
  return {
    target: TARGET,
    sonar: { searchIssues: () => Promise.resolve(issues) },
    git: { baseSha: () => Promise.resolve(BASE), blobSha: (_sha, file) => Promise.resolve(`blob-${file}`) },
    store,
    ledger: { append: (event) => Promise.resolve(void events.push(event)) },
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
  const triageStore = new MemoryTriageStore();
  const issues = options.issues ?? [];
  const runtime: TargetRuntime = {
    target: TARGET,
    scout: scoutDeps(issues, store, events),
    triageContext: (item) => Promise.resolve({ message: `m ${item.key}`, excerpt: "   1  code" }),
    reconcile: options.reconcile ?? reconcileDepsFor(),
    workflow: { ops: options.workflowOps ?? forbidden("ops") } as unknown as WorkflowDeps,
    ...(options.measures === undefined ? {} : { measures: options.measures }),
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
    now: () => new Date(),
    shouldStop: options.shouldStop ?? (() => false),
    sweep,
    runIssue,
  };
  return Object.assign(built, { deps, store, triageStore, events, order, runIssue, sweep, printed });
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

  it("honours --max-issues", async () => {
    const store = new MemoryStore();
    const h = harness(store, { issues: ["a", "b", "c"].map((n) => sonarIssue(n, `pkg-a/src/${n}.ts`)) });
    const summary = await runCrew(h.deps, { ...NIGHT, maxIssues: 2 });
    expect(summary.stopReason).toBe("max-issues");
    expect(h.runIssue).toHaveBeenCalledTimes(2);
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
