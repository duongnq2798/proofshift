import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Budget, chargedMicros, countUnknownRuns, isUnknownCost, parseUsdMicros, restoredMicros } from "../src/budget.js";
import { parseCrewArgs } from "../src/cli.js";
import { parseConfig } from "../src/config.js";
import {
  allowedPathsFor,
  createFixContextLoader,
  findPackageDir,
  IssueDirectory,
  organizationOf,
} from "../src/crew-context.js";
import { CrewLedger, formatDuration, formatLocalIso, formatLogLine, localDate } from "../src/crew-log.js";
import { assertDiffScope } from "../src/git.js";
import { MemoryStore } from "../src/memory-store.js";
import type { SonarIssue } from "../src/sonar.js";
import type { IssueRecord } from "../src/state.js";
import type { LedgerEvent } from "../src/store.js";
import {
  buildTriageInput,
  createAnthropicTriageProvider,
  excerptAround,
  FileTriageStore,
} from "../src/triage.js";

const TARGET = parseConfig({
  targets: [{ name: "timber", repo: "o/t", sonar_project: "myorg_timber", verify_cpu: ["npm test"] }],
}).targets[0]!;

function record(extra: Partial<IssueRecord> = {}): IssueRecord {
  return {
    key: "a1b2c3d4e5",
    target: "timber",
    sonarIssueKey: "AX1",
    rule: "typescript:S2871",
    severity: "MAJOR",
    filePath: "source-scraper/src/report.ts",
    line: 69,
    baseSha: "b".repeat(40),
    state: "LOCAL_VERIFIED",
    attempt: 0,
    tirionSessionId: "ps-a1b2c3d4e5",
    branch: "proofshift/a1b2c3d4e5",
    history: [
      { at: "2026-12-22T16:40:45.000Z", from: "WORKTREE_READY", to: "TIRION_RUNNING", note: "attempt 1" },
      { at: "2026-12-22T16:41:07.000Z", from: "TIRION_RUNNING", to: "LOCAL_VERIFIED", note: "ok" },
    ],
    ...extra,
  };
}

describe("log lines", () => {
  it("formats local time with its UTC offset", () => {
    const date = new Date("2026-12-22T16:41:07Z");
    expect(formatLocalIso(date, 420)).toBe("2026-12-22T23:41:07+07:00");
    expect(formatLocalIso(date, -330)).toBe("2026-12-22T11:11:07-05:30");
    expect(localDate(new Date())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("formats durations", () => {
    expect([formatDuration(22_000), formatDuration(252_000), formatDuration(3_720_000)]).toEqual([
      "22s",
      "4m12s",
      "1h02m",
    ]);
  });

  it("prints a transition like the spec example", () => {
    const event: LedgerEvent = {
      ts: "2026-12-22T16:41:07.000Z",
      agent: "fixer",
      key: "a1b2c3d4e5",
      from: "TIRION_RUNNING",
      to: "LOCAL_VERIFIED",
      kind: "transition",
      detail: "ok",
    };
    expect(formatLogLine(event, { record: record(), costMicros: 90_000, offsetMinutes: 420 })).toBe(
      "2026-12-22T23:41:07+07:00 [fixer] a1b2c3d4e5 S2871 source-scraper/src/report.ts:69 " +
        "TIRION_RUNNING → LOCAL_VERIFIED (22s, $0.09)",
    );
  });

  it("prints other events as kind: detail, and a refusal with its reason", () => {
    const base = { ts: "2026-12-22T16:41:07.000Z", agent: "crew", kind: "budget_exhausted", detail: "spent $8.01" };
    expect(formatLogLine(base, { record: undefined, costMicros: 0, offsetMinutes: 0 })).toBe(
      "2026-12-22T16:41:07+00:00 [crew] budget_exhausted: spent $8.01",
    );
    const refused = { ...base, agent: "triage", key: "a1b2c3d4e5", from: "QUEUED", to: "REFUSED", detail: "skip: false positive" };
    expect(formatLogLine(refused, { record: record({ line: 0 }), costMicros: 0, offsetMinutes: 0 })).toBe(
      "2026-12-22T16:41:07+00:00 [triage] a1b2c3d4e5 S2871 source-scraper/src/report.ts QUEUED → REFUSED — skip: false positive",
    );
  });

  it("CrewLedger writes the JSONL line, feeds the budget and prints once per event", async () => {
    const written: LedgerEvent[] = [];
    const observed: LedgerEvent[] = [];
    const printed: string[] = [];
    const store = new MemoryStore();
    await store.save(record());
    const ledger = new CrewLedger({
      sink: { append: (event) => Promise.resolve(void written.push(event)) },
      print: (line) => void printed.push(line),
      lookup: (key) => store.load(key),
      observe: (event) => void observed.push(event),
      offsetMinutes: 0,
    });
    const tirion = { ts: "2026-12-22T16:41:00.000Z", agent: "fixer", key: "a1b2c3d4e5", kind: "tirion", detail: "class=ok exit=0 usdMicros=90000" };
    await ledger.append(tirion);
    await ledger.append({ ...tirion, kind: "transition", from: "TIRION_RUNNING", to: "LOCAL_VERIFIED", ts: "2026-12-22T16:41:07.000Z", detail: "ok" });
    expect(written).toHaveLength(2);
    expect(observed).toHaveLength(2);
    expect(printed[1]).toContain("(22s, $0.09)");
  });
});

describe("budget helpers", () => {
  it("reads usdMicros from a detail and sums earlier spend for a restart", () => {
    expect(parseUsdMicros("class=ok exit=0 usdMicros=90000")).toBe(90_000);
    expect(parseUsdMicros("no spend here")).toBe(0);
    const events: LedgerEvent[] = [
      { ts: "t", agent: "fixer", kind: "tirion", detail: "usdMicros=100" },
      { ts: "t", agent: "triage", kind: "triage", detail: "route=fixer usdMicros=50 reason=x" },
      { ts: "t", agent: "fixer", kind: "verify", detail: "usdMicros=7" },
    ];
    expect(restoredMicros(events)).toBe(150);
  });

  it("treats usdMicros=unknown as a conservative 0.25 USD per run, and says so", () => {
    const unknown = "class=ok exit=0 usdMicros=unknown (the budget counts $0.25 for this run)";
    expect(isUnknownCost(unknown)).toBe(true);
    expect(isUnknownCost("class=ok exit=0 usdMicros=0")).toBe(false);
    expect(parseUsdMicros(unknown)).toBe(0);
    expect(chargedMicros(unknown)).toBe(250_000);
    expect(chargedMicros("usdMicros=0")).toBe(0);
    const events: LedgerEvent[] = [
      { ts: "t", agent: "fixer", kind: "tirion", detail: unknown },
      { ts: "t", agent: "fixer", kind: "tirion", detail: "class=ok exit=0 usdMicros=100" },
      { ts: "t", agent: "fixer", kind: "warning", detail: "usdMicros=unknown" },
    ];
    expect(restoredMicros(events)).toBe(250_100);
    expect(countUnknownRuns(events)).toBe(1);
    const budget = new Budget(1, restoredMicros(events), undefined, countUnknownRuns(events));
    expect(budget.estimateNote()).toBe("includes 1 Tirion run(s) of unknown cost, estimated at $0.25 each");
    budget.observe({ ...events[0]!, detail: unknown });
    expect(budget.unknownRunCount()).toBe(2);
    expect(budget.spentUsd()).toBeCloseTo(0.5001);
    expect(new Budget(1).estimateNote()).toBe("");
  });
});

describe("Triage input and store", () => {
  const source = Array.from({ length: 100 }, (_, index) => `line ${index + 1}`).join("\n");

  it("excerpts 40 numbered lines around the issue", () => {
    const lines = excerptAround(source, 50).split("\n");
    expect(lines).toHaveLength(40);
    expect(lines[0]).toContain("line 30");
    expect(lines.at(-1)).toContain("line 69");
    expect(excerptAround(source, 1).split("\n")[0]).toContain("line 1");
    expect(excerptAround(source, 100).split("\n").at(-1)).toContain("line 100");
    expect(excerptAround("a\nb", 1).split("\n")).toHaveLength(2);
  });

  it("puts rule, message, path, excerpt and verify items in the prompt", () => {
    const text = buildTriageInput({
      record: record(),
      message: "Add a compare function",
      excerpt: "  69  arr.sort()",
      verify: [
        { cmd: "npm test", mode: "pass" },
        { cmd: "make gate", mode: "no-regression" },
      ],
    });
    for (const part of ["typescript:S2871", "Add a compare function", "source-scraper/src/report.ts:69", "arr.sort()", "- npm test", "- make gate (no new defects allowed)"]) {
      expect(text).toContain(part);
    }
  });

  describe("on disk", () => {
    let dir: string;
    beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "ps-triage-"))));
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it("keeps a fixer decision across restarts", async () => {
      const store = new FileTriageStore(path.join(dir, "triage"));
      expect(await store.load("k1")).toBeUndefined();
      await store.save("k1", { route: "fixer", reason: "safe" });
      expect(await new FileTriageStore(path.join(dir, "triage")).load("k1")).toEqual({ route: "fixer", reason: "safe" });
    });
  });

  it("builds the real provider only when a key is set", () => {
    expect(createAnthropicTriageProvider({})).toBeUndefined();
    expect(createAnthropicTriageProvider({ ANTHROPIC_API_KEY: "  " })).toBeUndefined();
    expect(createAnthropicTriageProvider({ ANTHROPIC_API_KEY: "test-key" })?.id).toBe("claude-haiku-5-5");
  });
});

describe("fix context", () => {
  it("finds the nearest package, and allows only the file and that package's tests", async () => {
    const present = new Set(["/repo/model-builder/package.json", "/repo/package.json"]);
    const exists = (target: string) => Promise.resolve(present.has(target));
    expect(await findPackageDir("/repo", "model-builder/src/deep/a.ts", exists)).toBe("model-builder");
    expect(await findPackageDir("/repo", "tools/a.ts", exists)).toBe(".");
    const allowed = allowedPathsFor("model-builder/src/a.ts", "model-builder");
    expect(assertDiffScope(["model-builder/src/a.ts", "model-builder/src/a.test.ts", "model-builder/test/x/b.ts"], allowed).ok).toBe(true);
    expect(assertDiffScope(["model-builder/src/other.ts", "orchestrator/src/a.test.ts"], allowed).outside).toEqual([
      "model-builder/src/other.ts",
      "orchestrator/src/a.test.ts",
    ]);
    expect(organizationOf("myorg_timber-fork")).toBe("myorg");
  });

  it("loads the issue from Scout's memory, or from Sonar once for a record from an earlier run", async () => {
    const issue: SonarIssue = {
      key: "AX1", rule: "typescript:S2871", severity: "MAJOR", type: "CODE_SMELL", component: "myorg_timber:pkg/a.ts",
      filePath: "pkg/a.ts", line: 3, message: "m", status: "OPEN",
    };
    let searches = 0;
    const sonar = {
      searchIssues: () => Promise.resolve((searches++, [issue])),
      showRule: (key: string, org: string) => Promise.resolve({ key, name: org, htmlDesc: "<p>d</p>" }),
    };
    const directory = new IssueDirectory(TARGET, sonar);
    const load = createFixContextLoader({
      target: TARGET, directory, sonar, rootFor: () => Promise.resolve("/repo"),
      exists: (target) => Promise.resolve(target === "/repo/pkg/package.json"),
    });
    const context = await load(record({ sonarIssueKey: "AX1" }));
    await load(record({ sonarIssueKey: "AX1" }));
    expect(searches).toBe(1);
    expect(context.target.pkg).toBe("pkg");
    expect(context.rule.name).toBe("myorg");
    expect(context.allowedPaths[0]).toBe("pkg/a.ts");
  });

  it("fails clearly when Sonar no longer lists the issue", async () => {
    const directory = new IssueDirectory(TARGET, { searchIssues: () => Promise.resolve([]) });
    await expect(directory.find(record({ sonarIssueKey: "GONE" }))).rejects.toThrow("no longer lists issue GONE");
  });
});

describe("crew arguments", () => {
  it("parses flags and applies defaults", () => {
    expect(parseCrewArgs([])).toEqual({ config: "proofshift.yml", hours: 7, dryRun: false, verifyAll: false, triage: "model" });
    expect(
      parseCrewArgs(["--config", "x.yml", "--hours", "1.5", "--target", "timber", "--max-issues", "3", "--dry-run"]),
    ).toEqual({ config: "x.yml", hours: 1.5, target: "timber", maxIssues: 3, dryRun: true, verifyAll: false, triage: "model" });
  });

  it("takes --stay, off by default", () => {
    expect(parseCrewArgs("--stay".split(" ")).stay).toBe(true);
    expect(parseCrewArgs([]).stay).toBeUndefined();
  });

  it("takes --triage model or rules and nothing else", () => {
    expect(parseCrewArgs(["--triage", "rules"]).triage).toBe("rules");
    expect(parseCrewArgs(["--triage", "model"]).triage).toBe("model");
    expect(() => parseCrewArgs(["--triage", "magic"])).toThrow('--triage must be "model" or "rules"');
  });

  it("rejects bad values and unknown flags", () => {
    expect(() => parseCrewArgs(["--hours", "0"])).toThrow("--hours must be a positive number");
    expect(() => parseCrewArgs(["--max-issues", "2.5"])).toThrow("--max-issues must be a positive integer");
    expect(() => parseCrewArgs(["--bogus"])).toThrow();
    expect(() => parseCrewArgs(["stray"])).toThrow();
  });
});
