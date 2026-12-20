import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  baselineFile,
  brokenReason,
  checkoutBase,
  defaultCommandRunner,
  environmentFailure,
  expandVars,
  extractDefects,
  itemPackage,
  judgeNoRegression,
  normalizeLine,
  outputTail,
  runVerify,
  selectItems,
  wasInterrupted,
  type BaseCheckout,
  type CommandRunner,
  type VerifyItem,
  type VerifyOptions,
} from "../src/verify.js";

const BASE_SHA = "b".repeat(40);
const WORKTREE = "/wt";
const BASE_DIR = "/base";

const SILHOUETTE_CMD = "make monument/silhouette-gate MONUMENT=chua-mot-cot";

function silhouette(defects: number, ms = 1172): string {
  return `Silhouette gate fail for chua-mot-cot: 31 audit(s), ${defects} defect(s), took ${ms} ms $0\n`;
}

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "ps-verify-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

interface Harness {
  run: ReturnType<typeof vi.fn<CommandRunner>>;
  checkout: ReturnType<typeof vi.fn<(sha: string) => Promise<BaseCheckout>>>;
  options: VerifyOptions;
}

/** `outputs` maps a command to its output at the head (`wt`) and at the base checkout (`base`). */
function harness(
  outputs: Record<string, { head: string | [number, string]; base?: string | [number, string] }>,
  extra: Partial<VerifyOptions> = {},
): Harness {
  const run = vi.fn<CommandRunner>(async (cmd, cwd) => {
    const entry = outputs[cmd];
    if (entry === undefined) throw new Error(`unexpected command ${cmd}`);
    const pick = cwd.startsWith(BASE_DIR) ? entry.base : entry.head;
    const [exitCode, output] = Array.isArray(pick) ? pick : [0, pick ?? ""];
    return { exitCode, output, durationMs: 5 };
  });
  const checkout = vi.fn(async (): Promise<BaseCheckout> => ({ dir: BASE_DIR, dispose: async () => undefined }));
  return {
    run,
    checkout,
    options: {
      baselineDir: path.join(tmp, "baselines"),
      key: "k1",
      baseSha: BASE_SHA,
      changedFiles: [],
      run,
      checkoutBase: checkout,
      ...extra,
    },
  };
}

const noRegression = (cmd: string): VerifyItem => ({ cmd, mode: "no-regression" });
const pass = (cmd: string, cwd?: string): VerifyItem => ({ cmd, mode: "pass", cwd });

describe("extractDefects", () => {
  it("reads the silhouette summary and ignores timings and money", () => {
    const a = extractDefects(silhouette(8, 1172));
    const b = extractDefects(silhouette(8, 99));
    expect(a.count).toBe(8);
    expect(a.lines).toHaveLength(1);
    expect(a.lines).toEqual(b.lines);
    expect(a.lines[0]).toMatch(/^Silhouette gate fail for chua-mot-cot: audit\(s\), defect\(s\)/);
  });

  it("does not count a silhouette summary with zero defects", () => {
    expect(extractDefects("Silhouette gate fail for khue-van-cac: 28 audit(s), 0 defect(s)\n")).toEqual({
      count: 0,
      lines: [],
    });
  });

  it("collects FAIL, ✗ and error lines and counts occurrences", () => {
    const out = [
      "\u001b[31m FAIL \u001b[0m test/a.test.ts > sorts",
      "  ✗ keeps order",
      "src/a.ts:12:5 - error TS2345: bad argument",
      "src/a.ts:40:5 - error TS2345: bad argument",
      "Tests  0 failed | 12 passed",
      "Found no errors",
      "all good",
    ].join("\n");
    const defects = extractDefects(out);
    expect(defects.count).toBe(4);
    expect(defects.lines).toEqual([
      "✗ keeps order",
      "FAIL test/a.test.ts > sorts",
      "src/a.ts - error TS2345: bad argument",
    ]);
  });

  it("normalizes durations, money, positions and bare numbers", () => {
    expect(normalizeLine("FAIL a.ts:12:3 took 1172 ms, 2.5s, cost $0.09, 7 cases")).toBe("FAIL a.ts took , , cost , cases");
  });
});

describe("judgeNoRegression", () => {
  const base = { count: 2, lines: ["a", "b"], exitCode: 1 };

  it("passes the same defects, fewer defects and an equal count", () => {
    expect(judgeNoRegression({ count: 2, lines: ["a", "b"], exitCode: 1 }, base).ok).toBe(true);
    expect(judgeNoRegression({ count: 1, lines: ["a"], exitCode: 1 }, base).ok).toBe(true);
    expect(judgeNoRegression({ count: 0, lines: [], exitCode: 0 }, base).ok).toBe(true);
  });

  it("fails a new defect line", () => {
    const verdict = judgeNoRegression({ count: 2, lines: ["a", "c"], exitCode: 1 }, base);
    expect(verdict).toMatchObject({ ok: false, newDefects: ["c"] });
  });

  it("fails when the count grows with the same lines", () => {
    const verdict = judgeNoRegression({ count: 3, lines: ["a", "b"], exitCode: 1 }, base);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("grew from 2 to 3");
  });

  it("fails a non-zero exit where the baseline passed, and one with no recognizable defect", () => {
    expect(judgeNoRegression({ count: 0, lines: [], exitCode: 2 }, { count: 0, lines: [], exitCode: 0 }).ok).toBe(false);
    expect(judgeNoRegression({ count: 0, lines: [], exitCode: 2 }, base).ok).toBe(false);
  });
});

describe("selection", () => {
  it("finds the package of an item", () => {
    expect(itemPackage(pass("npm test", "model-builder/"))).toBe("model-builder");
    expect(itemPackage(pass("cd orchestrator && npm run lint && npm test"))).toBe("orchestrator");
    expect(itemPackage(pass("npm --prefix source-scraper test"))).toBe("source-scraper");
    expect(itemPackage(pass("npm run lint"))).toBeUndefined();
    expect(itemPackage(pass("npm run lint", "."))).toBeUndefined();
  });

  it("keeps package-less items and the packages the diff touches", () => {
    const items = [pass("npm run lint"), pass("cd model-builder && npm test"), pass("cd orchestrator && npm test")];
    const { selected, skipped } = selectItems(items, ["model-builder/src/a.ts"], false);
    expect(selected.map((i) => i.cmd)).toEqual(["npm run lint", "cd model-builder && npm test"]);
    expect(skipped.map((i) => i.cmd)).toEqual(["cd orchestrator && npm test"]);
    expect(selectItems(items, [], true).selected).toHaveLength(3);
  });

  it("does not match a package by prefix of its name", () => {
    const { selected } = selectItems([pass("cd model && npm test")], ["model-builder/a.ts"], false);
    expect(selected).toEqual([]);
  });

  it("expands known placeholders only", () => {
    expect(expandVars("npm test -- --workspace {{workspace}} {{other}}", { workspace: "orchestrator" })).toBe(
      "npm test -- --workspace orchestrator {{other}}",
    );
  });
});

describe("runVerify pass mode", () => {
  it("is ok on exit code 0 and fails otherwise, with the output tail", async () => {
    const h = harness({
      "npm run lint": { head: "clean" },
      "npm test": { head: [1, `${"noise\n".repeat(100)}1 failed`] },
    });
    const outcome = await runVerify(WORKTREE, [pass("npm run lint"), pass("npm test")], h.options);
    expect(outcome.ok).toBe(false);
    expect(outcome.results.map((r) => [r.cmd, r.ok, r.exitCode])).toEqual([
      ["npm run lint", true, 0],
      ["npm test", false, 1],
    ]);
    const failed = outcome.results[1];
    expect(failed?.outputTail.endsWith("1 failed")).toBe(true);
    expect(failed?.outputTail.split("\n").length).toBeLessThanOrEqual(40);
    expect(failed?.durationMs).toBe(5);
    expect(h.checkout).not.toHaveBeenCalled();
  });

  it("runs an item in its cwd and substitutes variables", async () => {
    const h = harness(
      { "npm test -- --workspace orchestrator": { head: "ok" } },
      { vars: { workspace: "orchestrator" }, changedFiles: ["pkg/a.ts"] },
    );
    const outcome = await runVerify(WORKTREE, [pass("npm test -- --workspace {{workspace}}", "pkg")], h.options);
    expect(outcome.ok).toBe(true);
    expect(h.run).toHaveBeenCalledWith("npm test -- --workspace orchestrator", path.resolve(WORKTREE, "pkg"), 600_000);
  });

  it("skips untouched packages and reports them", async () => {
    const h = harness({ "npm run lint": { head: "ok" } }, { changedFiles: ["root.ts"] });
    const outcome = await runVerify(WORKTREE, [pass("npm run lint"), pass("cd orchestrator && npm test")], h.options);
    expect(outcome.results).toHaveLength(1);
    expect(outcome.skipped).toEqual(["cd orchestrator && npm test"]);
  });

  it("runs everything with `all`", async () => {
    const h = harness(
      { "npm run lint": { head: "ok" }, "cd orchestrator && npm test": { head: "ok" } },
      { changedFiles: ["root.ts"], all: true },
    );
    const outcome = await runVerify(WORKTREE, [pass("npm run lint"), pass("cd orchestrator && npm test")], h.options);
    expect(outcome.results).toHaveLength(2);
    expect(outcome.skipped).toEqual([]);
  });

  it("passes the per-command timeout to the runner", async () => {
    const h = harness({ "npm run lint": { head: "ok" } }, { timeoutMs: 1234 });
    await runVerify(WORKTREE, [pass("npm run lint")], h.options);
    expect(h.run.mock.calls[0]?.[2]).toBe(1234);
  });
});

describe("runVerify no-regression mode", () => {
  it("passes when the head has the same defects as the baseline", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8, 900)], base: [1, silhouette(8, 1172)] } });
    const outcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(outcome.ok).toBe(true);
    const result = outcome.results[0];
    expect(result?.head?.count).toBe(8);
    expect(result?.baseline?.count).toBe(8);
    expect(result?.baseline?.baseSha).toBe(BASE_SHA);
    expect(result?.newDefects).toEqual([]);
  });

  it("fails a new defect and exposes both sets for the report", async () => {
    const h = harness({
      [SILHOUETTE_CMD]: { head: [1, `${silhouette(8)}FAIL monument chua-mot-cot roof overlap\n`], base: [1, silhouette(8)] },
    });
    const outcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(outcome.ok).toBe(false);
    const result = outcome.results[0];
    expect(result?.newDefects).toEqual(["FAIL monument chua-mot-cot roof overlap"]);
    expect(result?.head?.lines).toHaveLength(2);
    expect(result?.baseline?.lines).toHaveLength(1);
    expect(result?.reason).toContain("new defect");
  });

  it("passes a lower defect count", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(5)], base: [1, silhouette(8)] } });
    expect((await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options)).ok).toBe(true);
  });

  it("fails a higher defect count with the same summary line", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(9)], base: [1, silhouette(8)] } });
    const outcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(outcome.ok).toBe(false);
    expect(outcome.results[0]?.reason).toContain("grew from 8 to 9");
  });

  it("computes the baseline once per base sha and reuses it", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8)], base: [1, silhouette(8)] } });
    const items = [noRegression(SILHOUETTE_CMD)];
    await runVerify(WORKTREE, items, h.options);
    await runVerify(WORKTREE, items, h.options);
    await runVerify(WORKTREE, items, { ...h.options, key: "k2" });
    const baseRuns = h.run.mock.calls.filter(([, cwd]) => cwd.startsWith(BASE_DIR));
    expect(baseRuns).toHaveLength(1);
    expect(h.checkout).toHaveBeenCalledTimes(1);
    expect(h.run).toHaveBeenCalledTimes(4); // 3 head runs + 1 baseline run
    expect(readdirSync(path.join(tmp, "baselines", BASE_SHA))).toHaveLength(1);
    expect(existsSync(baselineFile(h.options.baselineDir, BASE_SHA, items[0] as VerifyItem))).toBe(true);
  });

  it("records a new baseline for a new base sha", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8)], base: [1, silhouette(8)] } });
    const items = [noRegression(SILHOUETTE_CMD)];
    await runVerify(WORKTREE, items, h.options);
    await runVerify(WORKTREE, items, { ...h.options, baseSha: "c".repeat(40) });
    expect(h.checkout).toHaveBeenCalledTimes(2);
  });

  it("opens one base checkout for several missing baselines and disposes it", async () => {
    const dispose = vi.fn(async () => undefined);
    const h = harness({ a: { head: [1, silhouette(1)], base: [1, silhouette(1)] }, b: { head: "ok", base: "ok" } });
    h.checkout.mockResolvedValue({ dir: BASE_DIR, dispose });
    await runVerify(WORKTREE, [noRegression("a"), noRegression("b")], h.options);
    expect(h.checkout).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("re-records a corrupt baseline", async () => {
    const h = harness({ a: { head: "ok", base: "ok" } });
    const file = baselineFile(h.options.baselineDir, BASE_SHA, noRegression("a"));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "{not json");
    expect((await runVerify(WORKTREE, [noRegression("a")], h.options)).ok).toBe(true);
    expect(h.checkout).toHaveBeenCalledTimes(1);
  });

  it("rejects a base sha that is not a plain name", async () => {
    const h = harness({ a: { head: "ok" } }, { baseSha: "../x" });
    await expect(runVerify(WORKTREE, [noRegression("a")], h.options)).rejects.toThrow(/invalid base sha/);
  });
});

const MODULE_NOT_FOUND =
  "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@sentry/node' imported from /tmp/proofshift-base-68eda475c6-x/base/orchestrator/src/instrument.ts\n";

describe("broken runs", () => {
  const item = noRegression(SILHOUETTE_CMD);
  const run = (exitCode: number, output: string) => ({ exitCode, output, durationMs: 1 });

  it("recognizes an environment failure, not a TypeScript diagnostic", () => {
    expect(environmentFailure(MODULE_NOT_FOUND)).toContain("ERR_MODULE_NOT_FOUND");
    expect(environmentFailure("Cannot find module './x.js'")).toBeDefined();
    expect(environmentFailure("bash: tsx: command not found")).toBeDefined();
    expect(environmentFailure("Error: spawn make ENOENT")).toBeDefined();
    expect(environmentFailure("bash: line 1: cd: orchestrator: No such file or directory")).toBeDefined();
    expect(environmentFailure("src/a.ts(1,1): error TS2307: Cannot find module './x.js'")).toBeUndefined();
    expect(environmentFailure(silhouette(8))).toBeUndefined();
  });

  it("calls a timeout, an environment failure and a missing summary line broken", () => {
    expect(brokenReason(item, run(124, "x\ntimed out after 600000 ms"))).toBe("timed out after 600000 ms");
    expect(brokenReason(item, run(1, MODULE_NOT_FOUND))).toContain("Cannot find package");
    expect(brokenReason(item, run(1, "make: *** [monument/silhouette-gate] Error 2"))).toContain("no summary line");
    expect(brokenReason(item, run(1, silhouette(8)))).toBeUndefined();
    expect(brokenReason(item, run(0, "all clear"))).toBeUndefined();
    expect(brokenReason(noRegression("npm test"), run(1, "FAIL a.test.ts"))).toBeUndefined();
  });

  it("does not save a crashed baseline, and says error instead of fail", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8)], base: [1, MODULE_NOT_FOUND] } });
    const outcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/^baseline broken: Error \[ERR_MODULE_NOT_FOUND\]/);
    expect(outcome.results[0]?.error).toBe(outcome.error);
    expect(existsSync(path.join(tmp, "baselines", BASE_SHA))).toBe(false);
  });

  it("retries a broken baseline once after linking dependencies again", async () => {
    const relink = vi.fn(async () => undefined);
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8)] } });
    h.checkout.mockResolvedValue({ dir: BASE_DIR, relink, dispose: async () => undefined });
    let baseRuns = 0;
    h.run.mockImplementation(async (_cmd, cwd) => {
      if (!cwd.startsWith(BASE_DIR)) return run(1, silhouette(8));
      baseRuns += 1;
      return baseRuns === 1 ? run(1, MODULE_NOT_FOUND) : run(1, silhouette(8));
    });
    const outcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(outcome.ok).toBe(true);
    expect(relink).toHaveBeenCalledTimes(1);
    expect(baseRuns).toBe(2);
    expect(readdirSync(path.join(tmp, "baselines", BASE_SHA))).toHaveLength(1);
  });

  it("relinks and retries once, then gives up on a baseline that stays broken", async () => {
    const relink = vi.fn(async () => undefined);
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8)], base: [1, MODULE_NOT_FOUND] } });
    h.checkout.mockResolvedValue({ dir: BASE_DIR, relink, dispose: async () => undefined });
    await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(relink).toHaveBeenCalledTimes(1);
    expect(h.run.mock.calls.filter(([, cwd]) => cwd.startsWith(BASE_DIR))).toHaveLength(2);
  });

  it("ignores a bad baseline already on disk and records it again", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8)], base: [1, silhouette(8)] } });
    const bad = extractDefects(MODULE_NOT_FOUND);
    expect(bad.lines.length).toBeGreaterThan(0); // the crash was parsed as a defect, as in the real run
    const file = baselineFile(h.options.baselineDir, BASE_SHA, noRegression(SILHOUETTE_CMD));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ cmd: SILHOUETTE_CMD, baseSha: BASE_SHA, exitCode: 1, recordedAt: "2026-12-20T03:00:00.000Z", ...bad, count: 2 }),
    );
    const outcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(outcome.ok).toBe(true);
    expect(outcome.results[0]?.baseline?.count).toBe(8);
    expect(h.checkout).toHaveBeenCalledTimes(1);
    expect(readFileSync(file, "utf8")).toContain('"count": 8');
  });

  it("still fails a real regression from 8 to 9 defects when both runs are healthy", async () => {
    const h = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(9)], base: [1, silhouette(8)] } });
    const outcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], h.options);
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeUndefined();
    expect(outcome.results[0]?.reason).toBe("defect count grew from 8 to 9");
  });

  it("calls a broken head run an error, not a regression, and stops there", async () => {
    const h = harness({
      [SILHOUETTE_CMD]: { head: [1, MODULE_NOT_FOUND], base: [1, silhouette(8)] },
      "npm run lint": { head: "ok" },
    });
    const items = [noRegression(SILHOUETTE_CMD), pass("npm run lint")];
    const outcome = await runVerify(WORKTREE, items, h.options);
    expect(outcome.error).toMatch(/^head run broken: /);
    expect(outcome.results).toHaveLength(1);
    expect(h.checkout).not.toHaveBeenCalled();
  });
});

describe("outputTail", () => {
  it("keeps the last lines and strips colors", () => {
    const text = Array.from({ length: 100 }, (_, i) => `\u001b[32mline ${i}\u001b[0m`).join("\n");
    const tail = outputTail(text).split("\n");
    expect(tail).toHaveLength(40);
    expect(tail.at(-1)).toBe("line 99");
  });
});

describe("defaultCommandRunner", () => {
  it("returns exit code and combined output", async () => {
    const out = await defaultCommandRunner("echo hi; echo oops >&2; exit 3", tmp, 10_000);
    expect(out.exitCode).toBe(3);
    expect(out.output).toContain("hi");
    expect(out.output).toContain("oops");
  });

  it("kills a command that outlives its timeout", async () => {
    const out = await defaultCommandRunner("sleep 5", tmp, 200);
    expect(out.exitCode).toBe(124);
    expect(out.output).toContain("timed out");
    expect(out.signal).toBeUndefined();
  });

  it("reports the signal that ended a command, and wasInterrupted knows signals and 130/143", async () => {
    const out = await defaultCommandRunner("kill -TERM $$", tmp, 10_000);
    expect(out.signal).toBe("SIGTERM");
    expect(wasInterrupted(out)).toBe(true);
    expect(wasInterrupted({ exitCode: 143, output: "", durationMs: 1 })).toBe(true);
    expect(wasInterrupted({ exitCode: 130, output: "", durationMs: 1 })).toBe(true);
    expect(wasInterrupted({ exitCode: 1, output: "", durationMs: 1 })).toBe(false);
    expect(wasInterrupted({ exitCode: 124, output: "", durationMs: 1 })).toBe(false);
  });
});

describe("interrupted runs", () => {
  it("marks a pass-mode command killed by a signal as interrupted", async () => {
    const h = harness({ "npm test": { head: [143, ""] } });
    const outcome = await runVerify(WORKTREE, [pass("npm test")], h.options);
    expect(outcome.results[0]).toMatchObject({ ok: false, interrupted: true });
  });

  it("marks an interrupted head or baseline run as an error and never saves its baseline", async () => {
    const head = harness({ [SILHOUETTE_CMD]: { head: [143, ""], base: [1, silhouette(8)] } });
    const headOutcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], head.options);
    expect(headOutcome.error).toMatch(/^head run broken: interrupted by exit code 143/);
    expect(headOutcome.results[0]?.interrupted).toBe(true);
    const base = harness({ [SILHOUETTE_CMD]: { head: [1, silhouette(8)], base: [130, ""] } });
    const baseOutcome = await runVerify(WORKTREE, [noRegression(SILHOUETTE_CMD)], base.options);
    expect(baseOutcome.error).toMatch(/^baseline broken: interrupted by/);
    expect(baseOutcome.results[0]?.interrupted).toBe(true);
    expect(existsSync(path.join(tmp, "baselines", BASE_SHA))).toBe(false);
  });

  it("does not mark an ordinary failure as interrupted", async () => {
    const h = harness({ "npm test": { head: [1, "FAIL"] } });
    const outcome = await runVerify(WORKTREE, [pass("npm test")], h.options);
    expect(outcome.results[0]?.interrupted).toBeUndefined();
  });
});

describe("checkoutBase", () => {
  function sh(cwd: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  }

  it("checks out the base sha, links node_modules and cleans up", async () => {
    const repo = path.join(tmp, "repo");
    mkdirSync(path.join(repo, "pkg"), { recursive: true });
    sh(repo, "init", "-q", "-b", "main");
    sh(repo, "config", "user.email", "t@example.test");
    sh(repo, "config", "user.name", "t");
    writeFileSync(path.join(repo, "pkg", "a.txt"), "base\n");
    sh(repo, "add", "-A");
    sh(repo, "commit", "-q", "-m", "base");
    const baseSha = sh(repo, "rev-parse", "HEAD");
    writeFileSync(path.join(repo, "pkg", "a.txt"), "head\n");
    mkdirSync(path.join(repo, "pkg", "node_modules"));
    writeFileSync(path.join(repo, "pkg", "node_modules", "dep.txt"), "dep\n");

    const checkout = await checkoutBase(repo, baseSha, "k1", ["pkg"]);
    const out = await defaultCommandRunner("cat pkg/a.txt && cat pkg/node_modules/dep.txt", checkout.dir, 10_000);
    expect(out.output).toBe("base\ndep\n");
    await checkout.dispose();
    expect(existsSync(checkout.dir)).toBe(false);
    expect(sh(repo, "worktree", "list")).not.toContain("proofshift-base");
    expect(existsSync(path.join(repo, "pkg", "node_modules", "dep.txt"))).toBe(true);
  });

  it("links every installed package, not only the ones the diff touches", async () => {
    const repo = path.join(tmp, "repo2");
    for (const pkg of ["orchestrator", "source-scraper", "docs"]) mkdirSync(path.join(repo, pkg), { recursive: true });
    sh(repo, "init", "-q", "-b", "main");
    sh(repo, "config", "user.email", "t@example.test");
    sh(repo, "config", "user.name", "t");
    for (const pkg of ["orchestrator", "source-scraper", "docs"]) writeFileSync(path.join(repo, pkg, "a.txt"), "base\n");
    sh(repo, "add", "-A");
    sh(repo, "commit", "-q", "-m", "base");
    const baseSha = sh(repo, "rev-parse", "HEAD");
    for (const pkg of ["orchestrator", "source-scraper"]) {
      mkdirSync(path.join(repo, pkg, "node_modules", "dep"), { recursive: true });
      writeFileSync(path.join(repo, pkg, "node_modules", "dep", "index.js"), pkg);
    }

    const checkout = await checkoutBase(repo, baseSha, "k2", ["source-scraper"]);
    try {
      expect(readFileSync(path.join(checkout.dir, "orchestrator", "node_modules", "dep", "index.js"), "utf8")).toBe("orchestrator");
      expect(readFileSync(path.join(checkout.dir, "source-scraper", "node_modules", "dep", "index.js"), "utf8")).toBe("source-scraper");
      expect(existsSync(path.join(checkout.dir, "docs", "node_modules"))).toBe(false);
    } finally {
      await checkout.dispose();
    }
  });
});
