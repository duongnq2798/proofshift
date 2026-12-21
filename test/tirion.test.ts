import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SubagentRunInput, SubagentSessionRecord } from "@future-agi/omega-core";
import type { SonarIssue, SonarRule } from "../src/sonar.js";
import {
  buildFixPrompt,
  buildTirionArgs,
  buildTirionEnv,
  classifyTirionExit,
  outputTailOf,
  parseStructured,
  runTirion,
  sweepOnStartup,
  trimRuleDescription,
  validateSessionId,
  type RunTirionOptions,
  type TirionDeps,
  type TirionExitClass,
} from "../src/tirion.js";

const FIXTURES = path.resolve(import.meta.dirname, "fixtures/tirion");
const ROOT = "/tmp/ps-root";

function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES, name), "utf8");
}

const argsOpts = {
  worktree: "/tmp/ps-root/.proofshift/wt/abc",
  sessionId: "ps-abc1234567",
  resultFile: "/tmp/ps-root/.proofshift/tirion/abc.json",
};

const issue: SonarIssue = {
  key: "AX1",
  rule: "typescript:S2871",
  severity: "CRITICAL",
  type: "BUG",
  component: "proj:source-scraper/src/report.ts",
  filePath: "source-scraper/src/report.ts",
  line: 69,
  message: "Provide a compare function to avoid sorting elements alphabetically.",
  status: "OPEN",
};

const rule: SonarRule = {
  key: "typescript:S2871",
  name: "Array sort needs a compare function",
  htmlDesc: "<p>The default <code>sort</code> is &quot;alphabetical&quot; &amp; surprising.</p>\n<h2>Why</h2>",
};

const target = { pkg: "source-scraper" };

function valueAfter(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

describe("buildTirionArgs", () => {
  it("contains every flag in the right form", () => {
    const args = buildTirionArgs({ ...argsOpts, timeoutS: 600, maxModelRequests: 25 });
    expect(valueAfter(args, "--prompt")).toBe("Do the task given on stdin.");
    expect(valueAfter(args, "--cd")).toBe(argsOpts.worktree);
    expect(valueAfter(args, "--session-id")).toBe("ps-abc1234567");
    expect(args).toContain("--resume-existing");
    expect(valueAfter(args, "--build-provider-profile")).toBe("anthropic");
    expect(valueAfter(args, "--build-base-model")).toBe("claude-sonnet-5-5");
    expect(valueAfter(args, "--format")).toBe("result-json");
    expect(valueAfter(args, "--result-file")).toBe(argsOpts.resultFile);
    expect(valueAfter(args, "--prompt-permission-mode")).toBe("fail-on-ask");
    expect(valueAfter(args, "--timeout")).toBe("600");
    expect(valueAfter(args, "--max-model-requests")).toBe("25");
  });

  it("uses default timeout and request cap, and custom provider and model", () => {
    const args = buildTirionArgs({ ...argsOpts, providerProfile: "p", baseModel: "m" });
    expect(valueAfter(args, "--timeout")).toBe("900");
    expect(valueAfter(args, "--max-model-requests")).toBe("40");
    expect(valueAfter(args, "--build-provider-profile")).toBe("p");
    expect(valueAfter(args, "--build-base-model")).toBe("m");
  });

  it("sends the prompt only once (never the task text)", () => {
    expect(buildTirionArgs(argsOpts).filter((a) => a === "--prompt")).toHaveLength(1);
  });

  it.each([
    ["sess_8f62fbee9f59c845", /sess_/],
    ["a".repeat(129), /length/],
    ["", /length/],
    ["ps bad id", /ASCII/],
    ["ps-é", /ASCII/],
  ])("rejects session id %j", (id, message) => {
    expect(() => buildTirionArgs({ ...argsOpts, sessionId: id })).toThrow(message);
  });

  it("accepts a 128-character slug", () => {
    expect(validateSessionId(`ps-${"a".repeat(125)}`)).toHaveLength(128);
  });
});

describe("buildFixPrompt", () => {
  const prompt = buildFixPrompt(issue, rule, target);

  it("names rule, location and message", () => {
    expect(prompt).toContain("typescript:S2871");
    expect(prompt).toContain("Array sort needs a compare function");
    expect(prompt).toContain("source-scraper/src/report.ts:69");
    expect(prompt).toContain(issue.message);
  });

  it("includes the exact test command, the no-commit rule and the output contract", () => {
    expect(prompt).toContain("npm --prefix source-scraper test");
    expect(prompt).toContain("Do not commit");
    expect(prompt).toContain("Change nothing else");
    expect(prompt).toContain("changed_files");
    expect(prompt).toContain("behavior_risk");
  });

  it("lists allowed files: the issue file plus package tests", () => {
    expect(prompt).toContain("- source-scraper/src/report.ts");
    expect(prompt).toContain("test files inside the package directory `source-scraper`");
    const explicit = buildFixPrompt(issue, rule, {
      pkg: "source-scraper",
      testFiles: ["source-scraper/test/report.test.ts"],
    });
    expect(explicit).toContain("- source-scraper/test/report.test.ts");
  });

  it("strips html from the rule description and trims it", () => {
    expect(prompt).toContain('The default sort is "alphabetical" & surprising. Why');
    expect(prompt).not.toContain("<p>");
    const long = trimRuleDescription(`<p>${"word ".repeat(1000)}</p>`);
    expect(long.length).toBeLessThanOrEqual(1201);
    expect(long.endsWith("…")).toBe(true);
  });

  it("keeps unclosed angle brackets and handles many of them quickly", () => {
    expect(trimRuleDescription("a <b>c</b> d < e")).toBe("a c d < e");
    expect(trimRuleDescription("x <<a>y")).toBe("x y");
    const start = Date.now();
    trimRuleDescription("<".repeat(100000));
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it("uses the target's fixer_test instead of the default command, and says what a sandbox limit is", () => {
    const fixerTest = "npm test -- --exclude test/git.test.ts";
    const text = buildFixPrompt(issue, rule, { ...target, fixerTest });
    expect(text).toContain(`exactly:\n${fixerTest}\n`);
    expect(text).not.toContain("npm --prefix");
    expect(text).toContain("fails only with `Invalid cross-device link` is a sandbox limit, so do not try to fix it");
    expect(text).toContain("the verifier runs the full suite outside the sandbox");
    expect(prompt).toContain("Invalid cross-device link");
  });

  it("omits the line when the issue has none", () => {
    const text = buildFixPrompt({ ...issue, line: undefined }, rule, target);
    expect(text).toContain("Location: source-scraper/src/report.ts\n");
  });
});

describe("classifyTirionExit", () => {
  it.each<[number, TirionExitClass]>([
    [0, "ok"],
    [1, "attempt_failed"],
    [2, "attempt_failed"],
    [3, "unknown_session"],
    [75, "retryable"],
    [130, "interrupted"],
    [143, "interrupted"],
    [99, "attempt_failed"],
  ])("exit %i -> %s", (code, expected) => {
    expect(classifyTirionExit(code)).toBe(expected);
  });

  it("maps exit 1 with permission_fail to its own class", () => {
    expect(classifyTirionExit(1, { exit_classification: "permission_fail" })).toBe(
      "permission_fail",
    );
  });

  it("refines exit 1 by result classification", () => {
    expect(classifyTirionExit(1, { exit_classification: "connection_lost" })).toBe("retryable");
    expect(classifyTirionExit(1, { exit_classification: "cancelled" })).toBe("interrupted");
    expect(classifyTirionExit(1, { exit_classification: "budget_cap" })).toBe("attempt_failed");
  });
});

describe("parseStructured", () => {
  const block = '{"changed_files":["a.ts"],"summary":"done","behavior_risk":"low"}';

  it("reads the last valid json block", () => {
    const text = `x\n\`\`\`json\n{"nope":1}\n\`\`\`\ny\n\`\`\`json\n${block}\n\`\`\``;
    expect(parseStructured(text)).toEqual({
      changed_files: ["a.ts"],
      summary: "done",
      behavior_risk: "low",
    });
  });

  it("returns undefined without a valid block", () => {
    expect(parseStructured("no block")).toBeUndefined();
    expect(parseStructured("```json\nnot json\n```")).toBeUndefined();
  });
});

describe("buildTirionEnv", () => {
  it("keeps only the allowed variables", () => {
    const env = buildTirionEnv({
      HOME: "/home/x",
      PATH: "/bin",
      TIRION_HOME: "/t",
      TIRION_BUILD_BASE_MODEL: "m",
      TIRION_VORTEX_TOKEN: "t",
      SECRET_X: "s3cret",
      GITHUB_TOKEN: "g",
      TIRION_OTHER: "o",
    });
    expect(env).toEqual({
      HOME: "/home/x",
      PATH: "/bin",
      TIRION_HOME: "/t",
      TIRION_BUILD_BASE_MODEL: "m",
      TIRION_VORTEX_TOKEN: "t",
    });
  });

  it("omits TIRION_HOME when unset", () => {
    expect(buildTirionEnv({ PATH: "/bin" })).toEqual({ PATH: "/bin" });
  });
});

interface FakeRun {
  status?: "succeeded" | "failed" | "timed_out" | "cancelled";
  exitCode?: number;
  resultFile?: string;
  stdout?: string;
  stderr?: string;
}

function fakeDeps(run: FakeRun): {
  deps: TirionDeps;
  starts: SubagentRunInput[];
  /** Every mkdir, rm, start and readFile, in the order they happened. */
  calls: string[];
} {
  const starts: SubagentRunInput[] = [];
  const calls: string[] = [];
  const status = run.status ?? "succeeded";
  const session = {
    id: "session-1",
    status,
    result: { status, exitCode: run.exitCode ?? 0, stdout: run.stdout ?? "", stderr: run.stderr ?? "", durationMs: 50_000, timedOut: false, cancelled: false },
  } as unknown as SubagentSessionRecord;
  const deps: TirionDeps = {
    supervisor: {
      start: vi.fn(async (input: SubagentRunInput) => {
        calls.push("start");
        starts.push(input);
        return { id: "session-1" } as SubagentSessionRecord;
      }),
      wait: vi.fn(async () => session),
      cancel: vi.fn(),
      sweepStaleSessions: vi.fn(async () => []),
      dispose: vi.fn(),
    },
    sandbox: { mode: "local" } as TirionDeps["sandbox"],
    readFile: vi.fn(async () => {
      calls.push("readFile");
      if (run.resultFile === undefined) throw new Error("ENOENT");
      return fixture(run.resultFile);
    }),
    mkdir: vi.fn(async (dir: string) => {
      calls.push(`mkdir ${dir}`);
    }),
    rm: vi.fn(async (file: string) => {
      calls.push(`rm ${file}`);
    }),
  };
  return { deps, starts, calls };
}

const runOpts: RunTirionOptions = {
  ...argsOpts,
  task: "the full task",
  projectRoot: ROOT,
  parentEnv: { HOME: "/home/x", PATH: "/bin", SECRET_X: "s3cret", TIRION_VORTEX_TOKEN: "v" },
};

describe("runTirion", () => {
  it("returns the parsed result of a successful run", async () => {
    const { deps, starts } = fakeDeps({ resultFile: "result-success.json" });
    const result = await runTirion(runOpts, deps);
    expect(result).toMatchObject({
      class: "ok",
      exitCode: 0,
      sessionId: "ps-abc1234567",
      tirionSessionId: "sess_8f62fbee9f59c845",
      usdMicros: 87097,
    });
    expect(result.finalText).toContain("source-scraper/src/report.ts");
    expect(result.structured).toBeUndefined();
    expect(starts).toHaveLength(1);
    expect(starts[0]?.task).toBe("the full task");
    expect(starts[0]?.cwd).toBe(argsOpts.worktree);
    expect(starts[0]?.profile.command).toBe("tirion");
    expect(valueAfter([...(starts[0]?.profile.args ?? [])], "--session-id")).toBe("ps-abc1234567");
  });

  it("gives the child a timeout 60 s above Tirion's own", async () => {
    const { deps, starts } = fakeDeps({ resultFile: "result-success.json" });
    await runTirion({ ...runOpts, timeoutS: 300 }, deps);
    const profile = starts[0]?.profile;
    expect(valueAfter([...(profile?.args ?? [])], "--timeout")).toBe("300");
    expect(profile?.timeoutMs).toBe(360_000);
  });

  it("passes no unrelated variables to the child", async () => {
    const { deps, starts } = fakeDeps({ resultFile: "result-success.json" });
    await runTirion(runOpts, deps);
    const env = starts[0]?.profile.env ?? {};
    expect(env).toEqual({ HOME: "/home/x", PATH: "/bin", TIRION_VORTEX_TOKEN: "v" });
    expect(env).not.toHaveProperty("SECRET_X");
    expect(JSON.stringify(starts[0]?.profile)).not.toContain("s3cret");
  });

  it("keeps process.env secrets out of the child env by default", async () => {
    vi.stubEnv("SECRET_X", "s3cret");
    try {
      const { deps, starts } = fakeDeps({ resultFile: "result-success.json" });
      await runTirion({ ...argsOpts, task: "t", projectRoot: ROOT }, deps);
      expect(starts[0]?.profile.env).not.toHaveProperty("SECRET_X");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("classifies a permission failure and still returns the result", async () => {
    const { deps } = fakeDeps({
      status: "failed",
      exitCode: 1,
      resultFile: "result-permission-fail.json",
    });
    const result = await runTirion(runOpts, deps);
    expect(result.class).toBe("permission_fail");
    expect(result.exitCode).toBe(1);
    expect(result.usdMicros).toBe(91352);
  });

  it("maps 75 to retryable and exit 3 to unknown_session without a result file", async () => {
    const retry = await runTirion(runOpts, fakeDeps({ status: "failed", exitCode: 75 }).deps);
    expect(retry).toMatchObject({ class: "retryable", usdMicros: null, finalText: "" });
    const unknown = await runTirion(runOpts, fakeDeps({ status: "failed", exitCode: 3 }).deps);
    expect(unknown.class).toBe("unknown_session");
  });

  it("treats an Omega timeout or cancel as interrupted", async () => {
    for (const status of ["timed_out", "cancelled"] as const) {
      const { deps } = fakeDeps({ status, exitCode: -1 });
      expect((await runTirion(runOpts, deps)).class).toBe("interrupted");
    }
  });

  describe("a Tirion that never started", () => {
    function missing(extra: Record<string, unknown>): TirionDeps {
      const { deps } = fakeDeps({ status: "failed", exitCode: 1 });
      const session = {
        id: "session-1",
        status: "failed",
        result: { status: "failed", exitCode: 1, durationMs: 12, stdout: "", stderr: "spawn tirion ENOENT", timedOut: false, cancelled: false, ...extra },
      } as unknown as SubagentSessionRecord;
      (deps.supervisor.wait as ReturnType<typeof vi.fn>).mockResolvedValue(session);
      return deps;
    }

    it.each([
      ["ENOENT", { stderr: "spawn tirion ENOENT" }],
      ["exit 127", { exitCode: 127, stderr: "" }],
      ["command not found", { exitCode: 127, stderr: "sh: 1: tirion: not found" }],
    ])("is not_started on %s, and costs 0, not the unknown estimate", async (_name, extra) => {
      const log = vi.fn();
      const result = await runTirion({ ...runOpts, log }, missing(extra));
      expect(result).toMatchObject({ class: "not_started", usdMicros: 0 });
      expect(result.notStartedDetail).toBeTruthy();
      expect(log).not.toHaveBeenCalled();
    });

    it.each([
      ["a sandbox refusal", { stderr: "Sandbox path escapes root: /work/crew-worktrees/express/abc" }],
      ["a spawn error", { stderr: "spawn tirion EACCES" }],
    ])("is not_started on %s, with the first line as the reason", async (_name, extra) => {
      const result = await runTirion(runOpts, missing(extra));
      expect(result).toMatchObject({ class: "not_started", usdMicros: 0, notStartedDetail: extra.stderr });
      expect(result.outputTail).toBeUndefined();
    });

    it("is still attempt_failed for a Sandbox-like line that is not the first one", async () => {
      expect((await runTirion(runOpts, missing({ stderr: "model said no\nSandbox path escapes root: /x" }))).class).toBe("attempt_failed");
    });

    it("is still attempt_failed for an ordinary non-zero exit, and for a slow or silent one", async () => {
      expect((await runTirion(runOpts, missing({ stderr: "model said no" }))).class).toBe("attempt_failed");
      expect((await runTirion(runOpts, missing({ stderr: "" }))).class).toBe("attempt_failed");
      expect((await runTirion(runOpts, missing({ durationMs: 60_000 }))).class).toBe("attempt_failed");
      expect((await runTirion(runOpts, missing({ stderr: "session not found" }))).class).toBe("attempt_failed");
    });

    it("is not not_started when Tirion wrote a result file", async () => {
      const deps = missing({});
      (deps.readFile as ReturnType<typeof vi.fn>).mockResolvedValue(JSON.stringify({ final_text: "x", exit_classification: "budget_cap" }));
      expect((await runTirion(runOpts, deps)).class).toBe("attempt_failed");
    });
  });

  describe("the tail of a failed run's output", () => {
    const lines = ["one", "", "two", "three", "four", "five", "six", "seven"];

    it("keeps the last 5 non-empty lines of stderr, on one line, in the result", async () => {
      const { deps } = fakeDeps({ status: "failed", exitCode: 1, stderr: `${lines.join("\n")}\n\n` });
      expect((await runTirion(runOpts, deps)).outputTail).toBe("three | four | five | six | seven");
    });

    it("falls back to stdout when stderr is empty, and has no tail after a clean exit", async () => {
      const failed = fakeDeps({ status: "failed", exitCode: 2, stdout: "only stdout" });
      expect((await runTirion(runOpts, failed.deps)).outputTail).toBe("only stdout");
      const clean = fakeDeps({ exitCode: 0, stderr: "a warning" });
      expect((await runTirion(runOpts, clean.deps)).outputTail).toBeUndefined();
    });

    it("keeps the end of at most 500 characters, and never prints a usdMicros= the budget could read", () => {
      const session = (stderr: string) => ({ result: { exitCode: 1, stdout: "", stderr } }) as unknown as SubagentSessionRecord;
      const long = outputTailOf(session(`${"x".repeat(900)}END`));
      expect(long).toHaveLength(501);
      expect(long?.startsWith("…")).toBe(true);
      expect(long?.endsWith("END")).toBe(true);
      expect(outputTailOf(session("usdMicros=unknown"))).toBe("usdMicros:unknown");
    });
  });

  it("treats an unreadable result file as no result", async () => {
    const { deps } = fakeDeps({ exitCode: 0 });
    expect(await runTirion(runOpts, deps)).toMatchObject({ class: "ok", finalText: "" });
  });

  it("creates the folder of the result file, and clears an old file, before Tirion starts", async () => {
    const { deps, calls } = fakeDeps({ resultFile: "result-success.json" });
    await runTirion(runOpts, deps);
    expect(calls.slice(0, 3)).toEqual([
      `mkdir ${path.dirname(argsOpts.resultFile)}`,
      `rm ${argsOpts.resultFile}`,
      "start",
    ]);
  });

  it("resolves a relative result file against the project root before it creates the folder", async () => {
    const { deps, calls } = fakeDeps({ resultFile: "result-success.json" });
    await runTirion({ ...runOpts, resultFile: ".proofshift/tirion/abc.json" }, deps);
    expect(calls[0]).toBe(`mkdir ${path.join(ROOT, ".proofshift/tirion")}`);
  });

  it("records the cost as unknown (null, not 0) and logs it when the result file is missing", async () => {
    const { deps } = fakeDeps({ exitCode: 1 });
    const log = vi.fn();
    const result = await runTirion({ ...runOpts, log }, deps);
    expect(result.usdMicros).toBeNull();
    expect(log).toHaveBeenCalledExactlyOnceWith("tirion: no result file (cost unknown)");
  });

  it("records a result file that carries no cost as 0, and logs nothing", async () => {
    const { deps } = fakeDeps({ exitCode: 0, resultFile: "result-success.json" });
    (deps.readFile as ReturnType<typeof vi.fn>).mockResolvedValue(JSON.stringify({ final_text: "done" }));
    const log = vi.fn();
    expect(await runTirion({ ...runOpts, log }, deps)).toMatchObject({ usdMicros: 0, finalText: "done" });
    expect(log).not.toHaveBeenCalled();
  });

  it("rejects a bad session id before starting anything", async () => {
    const { deps, starts } = fakeDeps({});
    await expect(runTirion({ ...runOpts, sessionId: "sess_x" }, deps)).rejects.toThrow(/sess_/);
    expect(starts).toHaveLength(0);
  });
});

describe("sweepOnStartup", () => {
  it("calls sweepStaleSessions", async () => {
    const { deps } = fakeDeps({});
    await sweepOnStartup(deps.supervisor);
    expect(deps.supervisor.sweepStaleSessions).toHaveBeenCalledTimes(1);
  });
});
