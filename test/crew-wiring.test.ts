import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { parseConfig } from "../src/config.js";
import { runCrew } from "../src/crew.js";
import { createCrewDeps, NO_MODEL_KEY_ERROR, type CrewSonar } from "../src/crew-wiring.js";
import type { SonarIssue } from "../src/sonar.js";
import type { LedgerEvent } from "../src/store.js";

const CONFIG = {
  targets: [
    {
      name: "proofshift",
      repo: "o/proofshift",
      sonar_project: "o_proofshift",
      verify_cpu: ["npm test"],
      refuse_paths: ["package-lock.json"],
    },
  ],
};

function issue(key: string, rule: string, filePath: string, extra: Partial<SonarIssue> = {}): SonarIssue {
  return {
    key,
    rule,
    severity: "MAJOR",
    type: "CODE_SMELL",
    component: `o_proofshift:${filePath}`,
    filePath,
    line: 3,
    message: `message of ${key}`,
    status: "OPEN",
    ...extra,
  };
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ps-wiring-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function options(extra: Partial<Parameters<typeof createCrewDeps>[0]>, sonar?: CrewSonar): Parameters<typeof createCrewDeps>[0] {
  return {
    config: parseConfig(CONFIG),
    projectRoot: dir,
    env: {},
    print: () => undefined,
    shouldStop: () => false,
    dryRun: true,
    ...(sonar === undefined ? {} : { overrides: { sonar } }),
    ...extra,
  };
}

describe("--triage", () => {
  it("model with no key fails with a message that points at --triage rules", async () => {
    await expect(createCrewDeps(options({ triage: "model" }))).rejects.toThrow(NO_MODEL_KEY_ERROR);
    await expect(createCrewDeps(options({}))).rejects.toThrow("--triage rules");
    expect(NO_MODEL_KEY_ERROR).toContain("--triage rules");
  });

  it("model with a key builds the model triager", async () => {
    const deps = await createCrewDeps(options({ triage: "model", env: { ANTHROPIC_API_KEY: "test-key" } }));
    expect(deps.triager.mode).toBe("model");
  });

  it("the command exits 1 with that error and starts nothing", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "");
    const file = path.join(dir, "proofshift.yml");
    writeFileSync(file, `targets:\n  - name: proofshift\n    repo: o/proofshift\n    sonar_project: o_proofshift\n    verify_cpu: ["npm test"]\n`);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await main(["crew", "--config", file, "--triage", "model", "--dry-run"])).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("--triage rules"));
      expect(await main(["crew", "--triage", "bogus"])).toBe(1);
    } finally {
      error.mockRestore();
    }
  });

  it("rules triage plans and records mode=rules on every triage event", async () => {
    const issues = [
      issue("A", "typescript:S2871", "src/sort.ts"),
      issue("B", "typescript:S4036", "src/verify.ts", { type: "VULNERABILITY" }),
      issue("C", "typescript:S9999", "src/other.ts", { type: "BUG" }),
    ];
    const sonar = {
      searchIssues: () => Promise.resolve(issues),
      getMeasures: () => Promise.resolve({}),
    } as unknown as CrewSonar;
    const printed: string[] = [];
    const events: LedgerEvent[] = [];
    const deps = await createCrewDeps(options({ triage: "rules", print: (line) => void printed.push(line) }, sonar));
    expect(deps.triager.mode).toBe("rules");
    const ledger = deps.ledger;
    deps.ledger = { append: (event) => (events.push(event), ledger.append(event)) };

    const summary = await runCrew(deps, { hours: 1, dryRun: true });

    expect(summary.plan.map((item) => item.filePath).sort()).toEqual(["src/other.ts", "src/sort.ts"]);
    const refusal = (await deps.store.list()).find((item) => item.filePath === "src/verify.ts");
    expect(refusal).toMatchObject({ state: "REFUSED" });
    expect(refusal?.refusedReason).toMatch(/^needs_human: rules: .*S4036/);
    const triage = events.filter((event) => event.agent === "triage");
    expect(triage.length).toBeGreaterThanOrEqual(4);
    expect(triage.every((event) => event.mode === "rules")).toBe(true);
    expect(events.find((event) => event.detail.includes("no rule matched; default to trying"))).toBeDefined();
    expect(printed.join("\n")).toContain("dry run: 2 issue(s) planned, 1 refused");
  });
});
