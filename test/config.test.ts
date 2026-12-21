import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isRefusedPath, loadConfig, parseConfig, severityRank } from "../src/config.js";

const EXAMPLE = path.resolve(import.meta.dirname, "../proofshift.example.yml");

const minimalTarget = {
  name: "demo",
  repo: "o/r",
  sonar_project: "o_r",
  verify_cpu: ["npm test"],
};

async function writeTemp(content: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "proofshift-config-"));
  const file = path.join(dir, "proofshift.yml");
  await writeFile(file, content, "utf8");
  return file;
}

describe("loadConfig", () => {
  it("loads the example file", async () => {
    const config = await loadConfig(EXAMPLE);
    expect(config.budget_usd).toBe(8);
    expect(config.targets.map((t) => t.name)).toEqual(["timber", "express-svc"]);
    const timber = config.targets[0]!;
    expect(timber.repo).toBe("duongnq2798/timber-nightshift-target");
    expect(timber.issue_filter.priority_rules).toEqual(["typescript:S2871", "typescript:S8786"]);
    const modes = timber.verify_cpu.filter((v) => v.mode === "no-regression");
    expect(modes).toHaveLength(1);
    expect(modes[0]!.cmd).toContain("chua-mot-cot");
    expect(timber.verify_cpu.at(-1)).toEqual({
      cmd: "make monument/silhouette-gate MONUMENT=khue-van-cac",
      mode: "pass",
    });
    expect(config.targets[1]!.refuse_paths).toEqual(["src/auth/**"]);
  });

  it("names the path when targets is missing", async () => {
    const file = await writeTemp("budget_usd: 3\n");
    await expect(loadConfig(file)).rejects.toThrow(/targets:/);
  });

  it("reports an unreadable file and invalid YAML readably", async () => {
    await expect(loadConfig("/nonexistent/proofshift.yml")).rejects.toThrow(/Cannot read config file/);
    const file = await writeTemp("targets: [unclosed\n");
    await expect(loadConfig(file)).rejects.toThrow(/Invalid YAML/);
  });
});

describe("parseConfig", () => {
  it("applies defaults", () => {
    const config = parseConfig({ targets: [minimalTarget] });
    expect(config.budget_usd).toBe(15);
    expect(config.max_retries_per_issue).toBe(2);
    expect(config.pacing).toEqual({ sonar_poll_seconds: 30, sonar_timeout_minutes: 20 });
    const target = config.targets[0]!;
    expect(target.base_branch).toBe("main");
    expect(target.workdir).toBeUndefined();
    expect(target.verify_e2e_optional).toEqual([]);
    expect(target.refuse_paths).toEqual([]);
    expect(target.issue_filter).toEqual({
      types: ["CODE_SMELL", "BUG", "VULNERABILITY"],
      max_severity: "CRITICAL",
      priority_rules: [],
    });
  });

  it("takes an optional fixer_test per target", () => {
    expect(parseConfig({ targets: [minimalTarget] }).targets[0]!.fixer_test).toBeUndefined();
    const config = parseConfig({ targets: [{ ...minimalTarget, fixer_test: "npm test -- --exclude a.test.ts" }] });
    expect(config.targets[0]!.fixer_test).toBe("npm test -- --exclude a.test.ts");
    expect(() => parseConfig({ targets: [{ ...minimalTarget, fixer_test: "" }] })).toThrow(/fixer_test/);
  });

  it("gives the proofshift dogfood target a plain fixer_test that skips the two git test files", async () => {
    const config = await loadConfig(path.resolve(import.meta.dirname, "../proofshift.yml"));
    const fixerTest = config.targets.find((target) => target.name === "proofshift")?.fixer_test ?? "";
    expect(fixerTest).toBe("npm test -- --exclude test/git.test.ts --exclude test/plug-fixture.test.ts");
    expect(fixerTest).not.toMatch(/\$\(|`|\$\{|;|&&|\|/);
  });

  it("normalizes string verify items and object defaults", () => {
    const config = parseConfig({
      targets: [
        {
          ...minimalTarget,
          verify_cpu: ["npm test", { cmd: "make x", mode: "no-regression", cwd: "sub" }, { cmd: "make y" }],
          verify_e2e_optional: ["npm run e2e"],
        },
      ],
    });
    const target = config.targets[0]!;
    expect(target.verify_cpu).toEqual([
      { cmd: "npm test", mode: "pass" },
      { cmd: "make x", mode: "no-regression", cwd: "sub" },
      { cmd: "make y", mode: "pass" },
    ]);
    expect(target.verify_e2e_optional).toEqual([{ cmd: "npm run e2e", mode: "pass" }]);
  });

  it("rejects duplicate target names with the path", () => {
    expect(() => parseConfig({ targets: [minimalTarget, minimalTarget] })).toThrow(
      /targets\[1\]\.name: duplicate target name "demo"/,
    );
  });

  it("lists every invalid field", () => {
    let message = "";
    try {
      parseConfig({
        budget_usd: -1,
        max_retries_per_issue: 9,
        targets: [{ name: "Bad Name", repo: "nope", sonar_project: "x", verify_cpu: [] }],
      });
    } catch (error) {
      message = (error as Error).message;
    }
    for (const field of ["budget_usd", "max_retries_per_issue", "targets[0].name", "targets[0].repo", "targets[0].verify_cpu"]) {
      expect(message).toContain(field);
    }
  });

  it("rejects an empty targets array, bad severity and bad verify mode", () => {
    expect(() => parseConfig({ targets: [] })).toThrow(/targets/);
    const bad = { ...minimalTarget, issue_filter: { max_severity: "HUGE" } };
    expect(() => parseConfig({ targets: [bad] })).toThrow(/issue_filter\.max_severity/);
    const badMode = { ...minimalTarget, verify_cpu: [{ cmd: "x", mode: "maybe" }] };
    expect(() => parseConfig({ targets: [badMode] })).toThrow(/verify_cpu\[0\]/);
  });

  it("takes an optional worktree_dir", () => {
    expect(parseConfig({ targets: [minimalTarget] }).targets[0]!.worktree_dir).toBeUndefined();
    const config = parseConfig({ targets: [{ ...minimalTarget, worktree_dir: "../wt/demo" }] });
    expect(config.targets[0]!.worktree_dir).toBe("../wt/demo");
    expect(() => parseConfig({ targets: [{ ...minimalTarget, worktree_dir: "" }] })).toThrow(/worktree_dir/);
  });

  it("rejects a worktree_dir inside the target's own clone, naming the target", () => {
    const inDefault = { ...minimalTarget, worktree_dir: ".proofshift/repos/demo/wt" };
    expect(() => parseConfig({ targets: [inDefault] })).toThrow(/target "demo".*inside/);
    const inWorkdir = { ...minimalTarget, workdir: "clones/demo", worktree_dir: "clones/demo" };
    expect(() => parseConfig({ targets: [inWorkdir] })).toThrow(/target "demo".*inside/);
    const beside = { ...minimalTarget, workdir: "clones/demo", worktree_dir: "clones/demo-wt" };
    expect(parseConfig({ targets: [beside] }).targets[0]!.worktree_dir).toBe("clones/demo-wt");
  });

  it("treats an empty document as missing targets", () => {
    expect(() => parseConfig(null)).toThrow(/targets/);
  });
});

describe("isRefusedPath", () => {
  const target = {
    refuse_paths: [
      "model-builder/src/roof-surface.ts",
      ".github/workflows/**",
      "scripts/gpu/**/*.py",
      "**/*.secret*",
    ],
  };

  it("matches workflow files", () => {
    expect(isRefusedPath(target, ".github/workflows/ci.yml")).toBe(true);
  });

  it("matches gpu python scripts, including nested", () => {
    expect(isRefusedPath(target, "scripts/gpu/x.py")).toBe(true);
    expect(isRefusedPath(target, "scripts/gpu/a/b/x.py")).toBe(true);
  });

  it("matches nested ** patterns and exact paths", () => {
    expect(isRefusedPath(target, "a/b/c/key.secret.json")).toBe(true);
    expect(isRefusedPath(target, "model-builder/src/roof-surface.ts")).toBe(true);
    expect(isRefusedPath(target, "./model-builder/src/roof-surface.ts")).toBe(true);
  });

  it("does not match unrelated paths", () => {
    expect(isRefusedPath(target, "src/index.ts")).toBe(false);
    expect(isRefusedPath(target, "scripts/gpu/x.ts")).toBe(false);
    expect(isRefusedPath({ refuse_paths: [] }, "anything.ts")).toBe(false);
  });
});

describe("severityRank", () => {
  it("orders severities", () => {
    expect(severityRank("INFO")).toBeLessThan(severityRank("MINOR"));
    expect(severityRank("CRITICAL")).toBeLessThan(severityRank("BLOCKER"));
    expect(severityRank("MAJOR")).toBe(2);
  });
});
