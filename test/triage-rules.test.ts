import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import type { IssueRecord } from "../src/state.js";
import { buildTriageInput, createTriager, type TriageInput } from "../src/triage.js";
import {
  createRulesTriageProvider,
  decideByRules,
  DEFAULT_REASON,
  nearRefusedPath,
  parseTriagePrompt,
  type RuleFacts,
} from "../src/triage-rules.js";

const TARGET = parseConfig({
  targets: [
    {
      name: "proofshift",
      repo: "o/proofshift",
      sonar_project: "o_proofshift",
      verify_cpu: ["npm test"],
      refuse_paths: [".github/workflows/**", "**/*.secret*", ".env*", "package-lock.json"],
    },
  ],
}).targets[0]!;

function record(rule: string, filePath: string, severity = "MAJOR"): IssueRecord {
  return {
    key: "k1",
    target: "proofshift",
    sonarIssueKey: "AX1",
    rule,
    severity,
    filePath,
    line: 12,
    baseSha: "b".repeat(40),
    state: "QUEUED",
    attempt: 0,
    tirionSessionId: "ps-k1",
    branch: "proofshift/k1",
    history: [],
  };
}

function input(rule: string, filePath: string, extra: Partial<TriageInput> = {}, severity = "MAJOR"): TriageInput {
  return { record: record(rule, filePath, severity), message: "Fix it", excerpt: "   1  code", verify: TARGET.verify_cpu, ...extra };
}

const triager = createTriager(createRulesTriageProvider([TARGET]), "rules");

function facts(extra: Partial<RuleFacts>): RuleFacts {
  return { rule: "typescript:S1854", severity: "MAJOR", type: "CODE_SMELL", target: undefined, message: "m", file: "src/a.ts", ...extra };
}

describe("rule-based Triage through the Omega agent", () => {
  it("is labelled as rules", () => {
    expect(triager.mode).toBe("rules");
  });

  it("routes S2871 to the fixer", async () => {
    const decision = await triager.decide(input("typescript:S2871", "src/sort.ts", { type: "CODE_SMELL" }));
    expect(decision.route).toBe("fixer");
  });

  it("routes S4036 in src/verify.ts to needs_human, blocked by the approval policy", async () => {
    const decision = await triager.decide(input("typescript:S4036", "src/verify.ts", { type: "VULNERABILITY" }));
    expect(decision.route).toBe("needs_human");
    expect(decision.reason).toContain("S4036");
  });

  it("lets S4036 through in test/ and scripts/", async () => {
    expect((await triager.decide(input("typescript:S4036", "test/git.test.ts"))).route).toBe("fixer");
    expect((await triager.decide(input("typescript:S4036", "scripts/plug-test.ts"))).route).toBe("fixer");
  });

  it("sends a CRITICAL vulnerability to needs_human but a MAJOR one to the fixer", async () => {
    const critical = input("typescript:S5122", "src/x.ts", { type: "VULNERABILITY" }, "CRITICAL");
    expect((await triager.decide(critical)).route).toBe("needs_human");
    const major = input("typescript:S5122", "src/x.ts", { type: "VULNERABILITY" }, "MAJOR");
    expect((await triager.decide(major)).route).toBe("fixer");
  });

  it("sends a file next to a refused path to needs_human, using its own target's refuse_paths", async () => {
    expect((await triager.decide(input("typescript:S1854", ".github/workflows/ci.yml"))).route).toBe("needs_human");
    expect((await triager.decide(input("typescript:S1854", "package-lock.json"))).route).toBe("needs_human");
  });
});

describe("decideByRules", () => {
  it.each(["S2871", "S8786", "S2310", "S7737", "S5145"])("sends the mechanical rule %s to the fixer", (rule) => {
    const decision = decideByRules(facts({ rule: `typescript:${rule}`, type: "BUG" }));
    expect(decision).toMatchObject({ route: "fixer" });
    expect(decision.reason).toContain(rule);
  });

  it("sends every other CODE_SMELL to the fixer", () => {
    expect(decideByRules(facts({ rule: "typescript:S9999" })).route).toBe("fixer");
  });

  it("defaults to trying, with the documented reason", () => {
    expect(decideByRules(facts({ rule: "typescript:S9999", type: "BUG" }))).toEqual({ route: "fixer", reason: DEFAULT_REASON });
    expect(DEFAULT_REASON).toBe("no rule matched; default to trying");
  });

  it.each([
    ["src/auth/login.ts", "m"],
    ["src/crypto.ts", "m"],
    ["src/hash-util.ts", "Use a stronger cipher"],
    ["src/a.ts", "Do not hard-code the password"],
    [".github/ISSUE_TEMPLATE/x.yml", "m"],
    ["deploy/run.ts", "m"],
    ["src/a.ts", "Review this deployment step"],
  ])("sends %s (%s) to needs_human", (file, message) => {
    expect(decideByRules(facts({ file, message })).route).toBe("needs_human");
  });

  it("does not trip on harmless words", () => {
    expect(decideByRules(facts({ file: "src/authors-note.ts", message: "Remove this unused import" })).route).toBe("fixer");
    expect(decideByRules(facts({ file: "src/verify.ts" })).route).toBe("fixer");
  });

  it("knows when a file is near a refused path", () => {
    const refuse = [".github/workflows/**", "**/*.secret*", "src/gen/api.ts"];
    expect(nearRefusedPath(refuse, ".github/workflows/ci.yml")).toBe(true);
    expect(nearRefusedPath(refuse, "config/db.secret.json")).toBe(true);
    expect(nearRefusedPath(refuse, "src/gen/other.ts")).toBe(true);
    expect(nearRefusedPath(refuse, "src/a.ts")).toBe(false);
    expect(nearRefusedPath(["package-lock.json"], "src/a.ts")).toBe(false);
  });
});

describe("parseTriagePrompt", () => {
  it("reads back what buildTriageInput wrote", () => {
    const text = buildTriageInput(input("typescript:S4036", "src/verify.ts", { type: "VULNERABILITY", message: "PATH is writable" }));
    expect(parseTriagePrompt(text)).toEqual({
      rule: "typescript:S4036",
      severity: "MAJOR",
      type: "VULNERABILITY",
      target: "proofshift",
      message: "PATH is writable",
      file: "src/verify.ts",
    });
  });

  it("leaves the type out when Sonar's is unknown", () => {
    expect(parseTriagePrompt(buildTriageInput(input("typescript:S1", "a.ts"))).type).toBeUndefined();
  });
});
