import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crewCommand, main } from "../src/cli.js";
import { parseConfig } from "../src/config.js";
import { localDate } from "../src/crew-log.js";
import { createRequeueDeps, parseRequeueArgs, requeueCommand, requeueIssues, type RequeueDeps } from "../src/requeue.js";
import type { IssueRecord, IssueState } from "../src/state.js";
import { CheckpointStore, type LedgerEvent } from "../src/store.js";
import { MemoryTriageStore } from "../src/triage.js";

const NOW = new Date("2026-12-21T09:00:00.000Z");
const BASE = "b".repeat(40);

function record(key: string, state: IssueState = "REFUSED", extra: Partial<IssueRecord> = {}): IssueRecord {
  return {
    key,
    target: "proofshift",
    sonarIssueKey: `AX-${key}`,
    rule: "typescript:S2871",
    severity: "CRITICAL",
    filePath: "src/git.ts",
    line: 242,
    baseSha: BASE,
    state,
    attempt: state === "REFUSED" ? 2 : 0,
    tirionSessionId: `ps-${key}`,
    branch: `proofshift/${key}`,
    history: [{ at: "2026-12-20T04:29:23.598Z", from: "LOCAL_VERIFY_FAILED", to: "REFUSED", note: "retries exhausted" }],
    ...(state === "REFUSED" ? { refusedReason: "retries exhausted" } : {}),
    ...extra,
  };
}

interface Fake {
  deps: RequeueDeps;
  records: Map<string, IssueRecord>;
  events: LedgerEvent[];
  triage: MemoryTriageStore;
  steps: string[];
}

function fake(records: IssueRecord[], worktrees: string[] = records.map((item) => `/wt/${item.key}`)): Fake {
  const map = new Map(records.map((item) => [item.key, item]));
  const events: LedgerEvent[] = [];
  const steps: string[] = [];
  const triage = new MemoryTriageStore();
  const deps: RequeueDeps = {
    store: {
      load: async (key) => map.get(key),
      save: async (item) => {
        steps.push(`save ${item.key} ${item.state}`);
        map.set(item.key, item);
      },
    },
    triageStore: {
      load: (key) => triage.load(key),
      save: (key, decision) => {
        steps.push(`triage ${key} ${decision.route}`);
        return triage.save(key, decision);
      },
      delete: (key) => {
        steps.push(`triage delete ${key}`);
        return triage.delete(key);
      },
    },
    ledger: {
      append: async (event) => {
        steps.push(`ledger ${event.kind}`);
        events.push(event);
      },
    },
    worktreeFor: (item) => `/wt/${item.key}`,
    exists: async (target) => worktrees.includes(target),
    resetWorktree: vi.fn(async (worktree: string) => {
      steps.push(`reset ${worktree}`);
    }),
    omegaCheckpointFor: (item) => `/state/${item.key}.omega.json`,
    removeFile: vi.fn(async (file: string) => {
      steps.push(`remove ${file}`);
    }),
    now: () => NOW,
  };
  return { deps, records: map, events, triage, steps };
}

describe("parseRequeueArgs", () => {
  it("takes keys and a reason", () => {
    expect(parseRequeueArgs(["a1", "b2", "--reason", "sandbox fixed"])).toEqual({ keys: ["a1", "b2"], reason: "sandbox fixed" });
    expect(parseRequeueArgs(["--reason", "r", "a1", "a1"]).keys).toEqual(["a1"]);
  });

  it("reads --retriage", () => {
    expect(parseRequeueArgs(["a1", "--reason", "r", "--retriage"])).toEqual({ keys: ["a1"], reason: "r", retriage: true });
  });

  it("needs a key and a non-empty reason", () => {
    expect(() => parseRequeueArgs(["--reason", "r"])).toThrow(/at least one issue key/);
    expect(() => parseRequeueArgs(["a1"])).toThrow(/needs a --reason/);
    expect(() => parseRequeueArgs(["a1", "--reason", "  "])).toThrow(/needs a --reason/);
    expect(() => parseRequeueArgs(["a1", "--reason", "r", "--bogus"])).toThrow();
  });
});

describe("requeueIssues", () => {
  it("moves a REFUSED record to QUEUED with attempt 0, resets its worktree to the base and logs the reason", async () => {
    const f = fake([record("a1")]);
    expect(await requeueIssues(f.deps, ["a1"], "result folder fixed")).toEqual(["a1"]);
    expect(f.records.get("a1")).toMatchObject({ state: "QUEUED", attempt: 0 });
    expect(f.records.get("a1")).not.toHaveProperty("refusedReason");
    expect(f.records.get("a1")?.history.at(-1)).toMatchObject({ from: "REFUSED", to: "QUEUED" });
    expect(f.deps.resetWorktree).toHaveBeenCalledExactlyOnceWith("/wt/a1", BASE);
    expect(f.events).toEqual([
      { ts: NOW.toISOString(), agent: "operator", key: "a1", kind: "requeued", detail: "result folder fixed" },
    ]);
  });

  it("clears the saved Omega checkpoint and tells the planner the fixer may take it, in a safe order", async () => {
    const f = fake([record("a1")]);
    await requeueIssues(f.deps, ["a1"], "again");
    expect(await f.triage.load("a1")).toEqual({ route: "fixer", reason: "requeued by operator: again" });
    expect(f.steps).toEqual([
      "reset /wt/a1",
      "remove /state/a1.omega.json",
      "triage a1 fixer",
      "save a1 QUEUED",
      "ledger requeued",
    ]);
  });

  it("with retriage saves no fixer decision, deletes a saved one and ends the ledger detail with (retriage)", async () => {
    const f = fake([record("a1")]);
    await f.triage.save("a1", { route: "fixer", reason: "model said so" });
    await requeueIssues(f.deps, ["a1"], "check the model", true);
    expect(await f.triage.load("a1")).toBeUndefined();
    expect(f.steps).toEqual([
      "reset /wt/a1",
      "remove /state/a1.omega.json",
      "triage delete a1",
      "save a1 QUEUED",
      "ledger requeued",
    ]);
    expect(f.records.get("a1")?.state).toBe("QUEUED");
    expect(f.events[0]?.detail).toBe("check the model (retriage)");
  });

  it("with retriage and no saved decision there is nothing to delete and still no fixer decision", async () => {
    const f = fake([record("a1")]);
    await requeueIssues(f.deps, ["a1"], "again", true);
    expect(await f.triage.load("a1")).toBeUndefined();
  });

  it("without retriage the detail is the reason alone", async () => {
    const f = fake([record("a1")]);
    await requeueIssues(f.deps, ["a1"], "again");
    expect(f.events[0]?.detail).toBe("again");
  });

  it("skips the reset for an issue that never had a worktree", async () => {
    const f = fake([record("a1")], []);
    await requeueIssues(f.deps, ["a1"], "again");
    expect(f.deps.resetWorktree).not.toHaveBeenCalled();
    expect(f.records.get("a1")?.state).toBe("QUEUED");
  });

  it("requeues several keys, one event each", async () => {
    const f = fake([record("a1"), record("b2")]);
    await requeueIssues(f.deps, ["a1", "b2"], "both");
    expect(f.events.map((event) => event.key)).toEqual(["a1", "b2"]);
  });

  it.each<IssueState>(["QUEUED", "TIRION_RUNNING", "PR_OPEN", "MERGED"])("refuses a %s record, and changes nothing", async (state) => {
    const f = fake([record("a1"), record("b2", state)]);
    await expect(requeueIssues(f.deps, ["a1", "b2"], "x")).rejects.toThrow(
      new RegExp(`nothing was requeued:\\n  - b2: is ${state}; only a REFUSED issue can be requeued`),
    );
    expect(f.steps).toEqual([]);
    expect(f.records.get("a1")?.state).toBe("REFUSED");
  });

  it("names an unknown key", async () => {
    const f = fake([record("a1")]);
    await expect(requeueIssues(f.deps, ["a1", "nope"], "x")).rejects.toThrow("nope: no such issue");
    expect(f.steps).toEqual([]);
  });
});

describe("a target with worktree_dir", () => {
  const config = parseConfig({
    targets: [
      { name: "proofshift", repo: "o/r", sonar_project: "o_r", verify_cpu: ["npm test"], worktree_dir: "../wt/proofshift" },
      { name: "plain", repo: "o/p", sonar_project: "o_p", verify_cpu: ["npm test"] },
    ],
  });

  it("resets the worktree at worktree_dir, not under .proofshift", async () => {
    const root = path.resolve(tmpdir(), "ps-root");
    const real = createRequeueDeps(root, () => undefined, () => NOW, config);
    const f = fake([record("a1")]);
    const reset = vi.fn(() => Promise.resolve());
    const deps: RequeueDeps = { ...f.deps, worktreeFor: real.worktreeFor, exists: () => Promise.resolve(true), resetWorktree: reset };
    await requeueIssues(deps, ["a1"], "retry");
    expect(reset).toHaveBeenCalledWith(path.resolve(root, "../wt/proofshift/a1"), BASE);
  });

  it("keeps the default path for a target without it, an unknown target and a missing config", () => {
    const root = path.resolve(tmpdir(), "ps-root");
    const withConfig = createRequeueDeps(root, () => undefined, () => NOW, config);
    const withoutConfig = createRequeueDeps(root, () => undefined, () => NOW);
    const expected = (target: string): string => path.join(root, ".proofshift", "worktrees", target, "a1");
    expect(withConfig.worktreeFor(record("a1", "REFUSED", { target: "plain" }))).toBe(expected("plain"));
    expect(withConfig.worktreeFor(record("a1", "REFUSED", { target: "gone" }))).toBe(expected("gone"));
    expect(withoutConfig.worktreeFor(record("a1"))).toBe(expected("proofshift"));
  });
});

describe("the command", () => {
  let dir: string;
  let cwd: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ps-requeue-"));
    cwd = process.cwd();
  });

  afterEach(() => {
    process.chdir(cwd);
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  async function seed(): Promise<CheckpointStore> {
    const checkpoints = path.join(dir, ".proofshift", "checkpoints");
    const store = new CheckpointStore(checkpoints);
    await store.save(record("a1b2c3d4e5"));
    mkdirSync(checkpoints, { recursive: true });
    writeFileSync(path.join(checkpoints, "a1b2c3d4e5.omega.json"), "{}");
    return store;
  }

  it("works on the real stores: record, triage decision, Omega checkpoint and ledger", async () => {
    const store = await seed();
    const printed: string[] = [];
    const deps = createRequeueDeps(dir, (line) => printed.push(line), () => NOW);
    await requeueCommand(["a1b2c3d4e5", "--reason", "result folder fixed"], deps);
    expect(await store.load("a1b2c3d4e5")).toMatchObject({ state: "QUEUED", attempt: 0 });
    expect(existsSync(path.join(dir, ".proofshift", "checkpoints", "a1b2c3d4e5.omega.json"))).toBe(false);
    const decision = readFileSync(path.join(dir, ".proofshift", "triage", "a1b2c3d4e5.json"), "utf8");
    expect(JSON.parse(decision)).toMatchObject({ route: "fixer" });
    const ledger = readFileSync(path.join(dir, "runs", localDate(NOW), "ledger.jsonl"), "utf8").trim().split("\n");
    expect(ledger.map((line) => JSON.parse(line) as unknown)).toEqual([
      { ts: NOW.toISOString(), agent: "operator", key: "a1b2c3d4e5", kind: "requeued", detail: "result folder fixed" },
    ]);
    expect(printed[0]).toContain("[operator] a1b2c3d4e5 S2871 src/git.ts:242 requeued: result folder fixed");
  });

  it("--retriage removes the saved decision file on the real stores", async () => {
    await seed();
    const triageDir = path.join(dir, ".proofshift", "triage");
    mkdirSync(triageDir, { recursive: true });
    writeFileSync(path.join(triageDir, "a1b2c3d4e5.json"), JSON.stringify({ route: "fixer", reason: "x" }));
    const deps = createRequeueDeps(dir, () => undefined, () => NOW);
    await requeueCommand(["a1b2c3d4e5", "--reason", "ask again", "--retriage"], deps);
    expect(existsSync(path.join(triageDir, "a1b2c3d4e5.json"))).toBe(false);
    const ledger = readFileSync(path.join(dir, "runs", localDate(NOW), "ledger.jsonl"), "utf8").trim();
    expect(JSON.parse(ledger)).toMatchObject({ kind: "requeued", detail: "ask again (retriage)" });
  });

  it("is reached as `crew requeue ...` (npm run crew -- requeue ...) and fails readably for a bad call", async () => {
    await seed();
    process.chdir(dir);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await crewCommand(["requeue", "a1b2c3d4e5", "--reason", "retry"]);
    expect(log).toHaveBeenLastCalledWith("requeued 1 issue(s): a1b2c3d4e5");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await main(["requeue", "a1b2c3d4e5", "--reason", "again"])).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("is QUEUED; only a REFUSED issue can be requeued"));
    expect(await main(["requeue", "a1b2c3d4e5"])).toBe(1);
  });
});
