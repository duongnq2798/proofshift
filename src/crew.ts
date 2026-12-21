import { OmegaSpendBudgetExceededError } from "@future-agi/omega-core";
import type { Budget } from "./budget.js";
import type { TargetConfig } from "./config.js";
import { formatDuration, shortRule } from "./crew-log.js";
import { formatMeasuresDetail } from "./ledger-format.js";
import type { RecordStore } from "./memory-store.js";
import { planAll } from "./planner.js";
import { ALREADY_DONE_NOTE, reconcileAll, type ReconcileDecision, type ReconcileDeps } from "./reconcile.js";
import { describeError } from "./retry.js";
import { runScout, type ScoutDeps, type ScoutResult } from "./scout.js";
import { isTerminal, transition, type IssueRecord } from "./state.js";
import type { LedgerEvent } from "./store.js";
import type { TriageDecision, TriageStore, Triager } from "./triage.js";
import type { IssueRunResult, WorkflowDeps } from "./workflow.js";

export const SCOUT_INTERVAL_MS = 30 * 60 * 1000;
export const MAX_FAILURES_PER_ISSUE = 2;
/** An idle wait checks for a stop signal at least this often. */
export const IDLE_TICK_MS = 5000;
const MS_PER_HOUR = 3_600_000;

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Everything the crew needs to work on one target. */
export interface TargetRuntime {
  target: TargetConfig;
  scout: Pick<ScoutDeps, "sonar" | "git" | "closePr" | "analysis">;
  /** What Triage reads besides the record: Sonar's message and a code excerpt. */
  triageContext(record: IssueRecord): Promise<{ message: string; excerpt: string; type?: string }>;
  reconcile: ReconcileDeps;
  workflow: WorkflowDeps;
  /** The target's project measures; the crew logs them at the start and at the end of the night. */
  measures?(): Promise<Record<string, string>>;
  /** The quality gate of the target's base branch (`OK`, `ERROR`, `NONE`), logged with the measures. */
  qualityGate?(): Promise<string>;
}

export interface CrewDeps {
  targets: readonly TargetRuntime[];
  store: RecordStore;
  triageStore: TriageStore;
  triager: Triager;
  budget: Budget;
  ledger: { append(event: LedgerEvent): Promise<void> };
  /** One log line. */
  print(line: string): void;
  now(): Date;
  /** True once SIGINT or SIGTERM arrived: no new work is picked. */
  shouldStop(): boolean;
  /** `sweepOnStartup` on the Tirion supervisor. */
  sweep(): Promise<unknown>;
  runIssue(record: IssueRecord, workflow: WorkflowDeps): Promise<IssueRunResult>;
  /** Waits `ms` (the idle wait of `--stay`). Absent: a real timer. */
  sleep?(ms: number): Promise<void>;
  /** Can Tirion run? Returns why not, or undefined when it can. Absent: no check. */
  preflight?(): Promise<string | undefined>;
}

export interface CrewOptions {
  hours: number;
  maxIssues?: number;
  dryRun?: boolean;
  scoutIntervalMs?: number;
  /** Stay on shift until the deadline: an empty backlog idles until the next scout instead of ending the run. */
  stay?: boolean;
}

export type StopReason =
  | "signal"
  | "deadline"
  | "budget"
  | "max-issues"
  | "backlog-empty"
  | "dry-run"
  /** Tirion is not runnable: the crew did nothing. */
  | "preflight"
  /** Tirion could not be started in the middle of the night (not the issue's fault). */
  | "infrastructure";

export interface CrewSummary {
  stopReason: StopReason;
  /** Workflows that ran (not counting records that were already finished). */
  issuesRun: number;
  /** The issues the planner ordered for the fixer, in the order they run (the dry run prints this). */
  plan: IssueRecord[];
}

function firstLine(text: string): string {
  return (text.split("\n")[0] ?? text).trim();
}

function errorText(error: unknown): string {
  return describeError(error);
}

function filteredStore(store: RecordStore, target: string): Pick<RecordStore, "list" | "listUnfinished"> {
  const only = async (records: Promise<IssueRecord[]>) => (await records).filter((record) => record.target === target);
  return { list: () => only(store.list()), listUnfinished: () => only(store.listUnfinished()) };
}

function describeDecision(decision: ReconcileDecision): string {
  if (decision.action === "skip" && decision.note === ALREADY_DONE_NOTE) return `skipped (${decision.note})`;
  return `${decision.action}: ${decision.note}`;
}

class Crew {
  private readonly started: number;
  private lastScout: number | undefined;
  private issuesRun = 0;
  private readonly failures = new Map<string, number>();
  private budgetReported = false;
  /** Set when an issue's Tirion could not be started: no new work is picked. */
  private infrastructure: string | undefined;

  constructor(
    private readonly deps: CrewDeps,
    private readonly options: CrewOptions,
  ) {
    this.started = deps.now().getTime();
  }

  // ---------------------------------------------------------- bookkeeping

  private log(agent: string, kind: string, detail: string, extra: Partial<LedgerEvent> = {}): Promise<void> {
    // Every triage event says who decided, so a rules decision is never read as a model decision.
    const mode = agent === "triage" ? { mode: this.deps.triager.mode } : {};
    return this.deps.ledger.append({ ts: this.deps.now().toISOString(), agent, kind, detail, ...mode, ...extra });
  }

  private runtimeFor(record: IssueRecord): TargetRuntime | undefined {
    return this.deps.targets.find((runtime) => runtime.target.name === record.target);
  }

  private get interval(): number {
    return this.options.scoutIntervalMs ?? SCOUT_INTERVAL_MS;
  }

  // -------------------------------------------------------------- startup

  /** Sweeps stale Tirion sessions, then logs what reconcile makes of every saved record. */
  private async startup(): Promise<void> {
    const swept = await this.deps.sweep();
    const count = Array.isArray(swept) ? swept.length : 0;
    await this.log("crew", "sweep", `${count} stale Tirion session(s) swept`);
    for (const runtime of this.deps.targets) {
      const store = filteredStore(this.deps.store, runtime.target.name);
      for (const decision of await reconcileAll(store, runtime.reconcile)) {
        await this.log("reconcile", "reconcile", describeDecision(decision), { key: decision.key });
      }
    }
  }

  /** Logs `measures_start` or `measures_end` for every target; a Sonar failure is logged, never fatal. */
  private async logMeasures(kind: "measures_start" | "measures_end"): Promise<void> {
    for (const runtime of this.deps.targets) {
      if (runtime.measures === undefined) continue;
      try {
        const measures = await runtime.measures();
        const gate = await this.readGate(runtime, kind);
        await this.log("crew", kind, formatMeasuresDetail(runtime.target.name, measures, gate));
      } catch (error) {
        await this.log("crew", "error", `${kind} ${runtime.target.name}: ${errorText(error)}`);
      }
    }
  }

  /** The base branch gate for the measures line; a failed read is logged and says `unknown`, never fatal. */
  private async readGate(runtime: TargetRuntime, kind: string): Promise<string | undefined> {
    if (runtime.qualityGate === undefined) return undefined;
    try {
      return await runtime.qualityGate();
    } catch (error) {
      await this.log("crew", "error", `${kind} ${runtime.target.name} quality_gate: ${errorText(error)}`);
      return "unknown";
    }
  }

  /** Records a crash left half-way: they run before any new work, whatever the budget says. */
  private async unfinishedFirst(): Promise<void> {
    const unfinished = (await this.deps.store.listUnfinished())
      .filter((record) => record.state !== "QUEUED" && !this.tooManyFailures(record.key))
      .sort((a, b) => a.key.localeCompare(b.key));
    for (const record of unfinished) {
      if (this.deps.shouldStop() || this.infrastructure !== undefined) return;
      await this.runOne(record);
    }
  }

  // ---------------------------------------------------------------- scout

  private scoutDue(): boolean {
    return this.lastScout === undefined || this.deps.now().getTime() - this.lastScout >= this.interval;
  }

  private async scoutTarget(runtime: TargetRuntime): Promise<ScoutResult | undefined> {
    try {
      return await runScout({
        target: runtime.target,
        ...runtime.scout,
        store: this.deps.store,
        ledger: this.deps.ledger,
        now: this.deps.now,
      });
    } catch (error) {
      await this.log("scout", "error", `${runtime.target.name}: ${errorText(error)}`);
      return undefined;
    }
  }

  private async scoutAll(): Promise<void> {
    for (const runtime of this.deps.targets) await this.scoutTarget(runtime);
    this.lastScout = this.deps.now().getTime();
  }

  /** Scout every target, then triage whatever is still QUEUED without a decision. */
  private async refreshBacklog(): Promise<void> {
    await this.scoutAll();
    await this.triageQueued();
  }

  /**
   * `refreshBacklog`, then the records left half-way during the night (a workflow that failed on a network error
   * waits in its state, not in QUEUED), so they resume in this process and not at the next start.
   */
  private async refreshAndResume(): Promise<void> {
    await this.refreshBacklog();
    await this.unfinishedFirst();
  }

  // --------------------------------------------------------------- triage

  private async triageQueued(): Promise<void> {
    const queued = (await this.deps.store.list()).filter((item) => item.state === "QUEUED");
    // In plan order, so a budget that runs out mid-way has triaged the most wanted issues first.
    for (const record of planAll(queued, this.deps.targets.map((item) => item.target))) {
      const runtime = this.runtimeFor(record);
      if (runtime === undefined || (await this.deps.triageStore.load(record.key)) !== undefined) continue;
      if (this.deps.budget.exhausted()) return;
      if (!(await this.triageOne(record, runtime))) return;
    }
  }

  /** Returns false when triage cannot go on (budget ceiling, provider failure): the rest stay QUEUED. */
  private async triageOne(record: IssueRecord, runtime: TargetRuntime): Promise<boolean> {
    const before = this.deps.budget.omegaUsdMicros();
    const tokensBefore = this.deps.budget.omegaTokens();
    try {
      const context = await runtime.triageContext(record);
      const decision = await this.deps.triager.decide({ record, ...context, verify: runtime.target.verify_cpu });
      const spent = this.deps.budget.omegaUsdMicros() - before;
      await this.applyDecision(record, decision, spent, this.deps.budget.omegaTokens() - tokensBefore);
      return true;
    } catch (error) {
      const budget = error instanceof OmegaSpendBudgetExceededError;
      await this.log("triage", budget ? "budget" : "error", errorText(error), { key: record.key });
      return false;
    }
  }

  /** Rule-based triage runs no model: its tokens and cost are 0, whatever the stand-in provider metered. */
  private triageDetail({ route, reason }: TriageDecision, usdMicros: number, tokens: number): string {
    if (this.deps.triager.mode === "rules") return `route=${route} mode=rules usdMicros=0 tokens=0 reason=${reason}`;
    return `route=${route} usdMicros=${usdMicros} tokens=${tokens} reason=${reason}`;
  }

  private async applyDecision(
    record: IssueRecord,
    decision: TriageDecision,
    usdMicros: number,
    tokens: number,
  ): Promise<void> {
    const { route, reason } = decision;
    const detail = this.triageDetail(decision, usdMicros, tokens);
    await this.log("triage", "triage", detail, { key: record.key });
    if (route === "fixer") return this.deps.triageStore.save(record.key, decision);
    const note = `${route}: ${reason}`;
    const refused = transition(record, "REFUSED", note, this.deps.now());
    await this.deps.store.save(refused);
    await this.log("triage", "transition", note, { key: record.key, from: "QUEUED", to: "REFUSED" });
  }

  // -------------------------------------------------------------- planner

  /** QUEUED issues Triage sent to the fixer, in the order they should run. */
  private async plan(): Promise<IssueRecord[]> {
    const ready: IssueRecord[] = [];
    for (const record of await this.deps.store.list()) {
      const usable = record.state === "QUEUED" && this.runtimeFor(record) !== undefined;
      if (usable && !this.tooManyFailures(record.key) && (await this.deps.triageStore.load(record.key))?.route === "fixer") ready.push(record);
    }
    return planAll(
      ready,
      this.deps.targets.map((runtime) => runtime.target),
    );
  }

  private async pickNext(): Promise<IssueRecord | undefined> {
    const due = this.scoutDue();
    if (due) await this.refreshAndResume();
    let plan = await this.plan();
    if (plan.length === 0 && !due) {
      await this.refreshAndResume();
      plan = await this.plan();
    }
    return plan[0];
  }

  // ------------------------------------------------------------- one issue

  private async runOne(record: IssueRecord): Promise<void> {
    const runtime = this.runtimeFor(record);
    if (runtime === undefined) return;
    try {
      const result = await this.deps.runIssue(record, runtime.workflow);
      if (result.status === "skipped") return;
      if (result.infrastructure !== undefined) return this.stopForInfrastructure(record.key, result.infrastructure);
      this.issuesRun++;
      if (result.status !== "succeeded" && !isTerminal(result.record.state)) {
        const cause = result.error === undefined ? "" : `: ${firstLine(result.error)}`;
        await this.fail(record.key, `workflow ${result.status} in ${result.record.state}${cause}; the next run resumes it`);
      }
    } catch (error) {
      await this.fail(record.key, errorText(error));
    }
  }

  /** Not the issue's fault and not an attempt: the crew stops, like at the spend cap, and the record is untouched. */
  private async stopForInfrastructure(key: string, reason: string): Promise<void> {
    this.infrastructure = reason;
    await this.log("crew", "infrastructure", `${reason}; the crew stops, ${key} stays queued for the next start`, { key });
  }

  private tooManyFailures(key: string): boolean {
    return (this.failures.get(key) ?? 0) >= MAX_FAILURES_PER_ISSUE;
  }

  /** An issue that fails twice in one night is left for the next start, so one bad issue cannot stall the loop. */
  private async fail(key: string, detail: string): Promise<void> {
    this.failures.set(key, (this.failures.get(key) ?? 0) + 1);
    await this.log("crew", "error", detail, { key });
  }

  // ----------------------------------------------------------------- loop

  private stopReason(): StopReason | undefined {
    if (this.deps.shouldStop()) return "signal";
    if (this.infrastructure !== undefined) return "infrastructure";
    if (this.deps.now().getTime() >= this.started + this.options.hours * MS_PER_HOUR) return "deadline";
    const { maxIssues } = this.options;
    if (maxIssues !== undefined && this.issuesRun >= maxIssues) return "max-issues";
    if (this.deps.budget.exhausted()) return "budget";
    return undefined;
  }

  private async reportBudget(): Promise<void> {
    if (this.budgetReported) return;
    this.budgetReported = true;
    const { budget } = this.deps;
    const estimate = budget.estimateNote();
    await this.log(
      "crew",
      "budget_exhausted",
      `spent $${budget.spentUsd().toFixed(2)} of $${budget.limitUsd.toFixed(2)}${estimate === "" ? "" : ` (${estimate})`}; no new issues will start`,
    );
  }

  /**
   * `--stay`, backlog empty: waits until the next scout is due, never past the deadline, and looks for a stop signal
   * every few seconds. The idle span is in the ledger, so the report does not count it as work.
   */
  private async idle(): Promise<void> {
    const begin = this.deps.now().getTime();
    const deadline = this.started + this.options.hours * MS_PER_HOUR;
    const nextScout = (this.lastScout ?? begin) + this.interval;
    const until = Math.min(nextScout, deadline);
    await this.log("crew", "idle", `backlog empty; next scout at ${new Date(nextScout).toISOString()}`);
    const sleep = this.deps.sleep?.bind(this.deps) ?? realSleep;
    for (let now = begin; now < until && !this.deps.shouldStop(); now = this.deps.now().getTime()) {
      await sleep(Math.min(IDLE_TICK_MS, until - now));
    }
    await this.log("crew", "idle_end", `idle ${formatDuration(this.deps.now().getTime() - begin)}`);
  }

  private async loop(): Promise<StopReason> {
    for (;;) {
      const reason = this.stopReason();
      if (reason !== undefined) return reason;
      const next = await this.pickNext();
      if (this.deps.budget.exhausted()) continue; // triage may have used up the rest: stopReason ends the night
      if (this.infrastructure !== undefined) continue; // a resumed record found the infrastructure down
      if (next !== undefined) await this.runOne(next);
      else if (this.options.stay === true) await this.idle();
      else return "backlog-empty";
    }
  }

  /** Before anything else: a Tirion that cannot run stops the night with no scout, triage, worktree or record change. */
  private async preflightFailure(): Promise<string | undefined> {
    const failure = await this.deps.preflight?.();
    if (failure !== undefined) await this.log("crew", "preflight", `tirion not runnable: ${failure}`);
    return failure;
  }

  async run(): Promise<CrewSummary> {
    if ((await this.preflightFailure()) !== undefined) return { stopReason: "preflight", issuesRun: 0, plan: [] };
    await this.startup();
    await this.logMeasures("measures_start");
    // Scout before the unfinished records run: it retires the older record of an issue that has a newer key,
    // so a record that went stale during the night off is never resumed, gated and merged.
    await this.scoutAll();
    await this.unfinishedFirst();
    // What the scout queued, or `crew requeue --retriage` left undecided, must not wait behind older decisions.
    if (this.stopReason() === undefined) await this.triageQueued();
    const stopReason = await this.loop();
    if (stopReason === "budget") await this.reportBudget();
    await this.logMeasures("measures_end");
    const elapsed = formatDuration(this.deps.now().getTime() - this.started);
    const kind = stopReason === "signal" ? "shutdown" : "finished";
    await this.log("crew", kind, `${stopReason} after ${elapsed}, ${this.issuesRun} issue(s) run`);
    return { stopReason, issuesRun: this.issuesRun, plan: [] };
  }

  /** Scout, Triage and Planner only: prints the plan and touches neither git nor Tirion. */
  async dryRun(): Promise<CrewSummary> {
    const failure = await this.deps.preflight?.();
    if (failure !== undefined) this.deps.print(`warning: preflight: tirion not runnable: ${failure}`);
    await this.refreshBacklog();
    const plan = await this.plan();
    const refused = (await this.deps.store.list()).filter((record) => record.state === "REFUSED");
    this.deps.print(`dry run: ${plan.length} issue(s) planned, ${refused.length} refused`);
    plan.forEach((record, index) => this.deps.print(this.planLine(record, index + 1)));
    for (const record of refused) {
      this.deps.print(`  refused ${record.key} ${shortRule(record.rule)} ${record.filePath}: ${record.refusedReason ?? ""}`);
    }
    return { stopReason: "dry-run", issuesRun: 0, plan };
  }

  private planLine(record: IssueRecord, position: number): string {
    const where = record.line > 0 ? `${record.filePath}:${record.line}` : record.filePath;
    const target = this.deps.targets.length > 1 ? ` [${record.target}]` : "";
    return `  ${position}. ${record.key} ${shortRule(record.rule)} ${where} ${record.severity}${target}`;
  }
}

/** The night: startup reconcile, unfinished issues, then Scout → Triage → Planner → one issue at a time. */
export async function runCrew(deps: CrewDeps, options: CrewOptions): Promise<CrewSummary> {
  const crew = new Crew(deps, options);
  return options.dryRun === true ? crew.dryRun() : crew.run();
}
