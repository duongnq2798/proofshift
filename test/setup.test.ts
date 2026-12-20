import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertDiffScope, changedFiles, commitWithTrailers, ensureWorktree, isSetupArtifact, SETUP_MARKER } from "../src/git.js";
import { ensureSetup, hashCommands } from "../src/setup.js";
import type { CommandRunner } from "../src/verify.js";

function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

let tmp: string;
let repo: string;
let root: string;
let baseSha: string;
let worktree: string;

beforeEach(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "ps-setup-"));
  repo = path.join(tmp, "repo");
  root = path.join(tmp, "wt");
  mkdirSync(repo);
  sh(repo, "init", "-b", "main");
  sh(repo, "config", "user.name", "Test");
  sh(repo, "config", "user.email", "test@example.com");
  sh(repo, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(repo, "a.ts"), "export const a = 1;\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-m", "init");
  baseSha = sh(repo, "rev-parse", "HEAD");
  worktree = await ensureWorktree(repo, "k1", baseSha, root);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** A runner that "installs" dependencies the way `npm ci` does: a `node_modules` folder, nested ones included. */
function installer(exitCodes: Record<string, number> = {}): ReturnType<typeof vi.fn<CommandRunner>> {
  return vi.fn<CommandRunner>(async (cmd, cwd) => {
    mkdirSync(path.join(cwd, "node_modules", "dep"), { recursive: true });
    writeFileSync(path.join(cwd, "node_modules", "dep", "index.js"), "x");
    return { exitCode: exitCodes[cmd] ?? 0, output: `ran ${cmd}`, durationMs: 1 };
  });
}

describe("ensureSetup", () => {
  it("runs every command once, then skips while the marker matches", async () => {
    const run = installer();
    const commands = ["npm ci", "cd sub && npm ci"];
    expect(await ensureSetup(worktree, baseSha, commands, { run })).toEqual({ status: "ran", commands: 2 });
    expect(run.mock.calls.map(([cmd, cwd]) => [cmd, cwd])).toEqual([
      ["npm ci", worktree],
      ["cd sub && npm ci", worktree],
    ]);
    expect(await ensureSetup(worktree, baseSha, commands, { run })).toEqual({ status: "skipped" });
    expect(run).toHaveBeenCalledTimes(2);
    const marker = JSON.parse(readFileSync(path.join(worktree, SETUP_MARKER), "utf8")) as Record<string, string>;
    expect(marker).toEqual({ baseSha, commandsHash: hashCommands(commands) });
  });

  it("runs again when the commands or the base sha change", async () => {
    const run = installer();
    await ensureSetup(worktree, baseSha, ["npm ci"], { run });
    await ensureSetup(worktree, baseSha, ["npm ci --ignore-scripts"], { run });
    await ensureSetup(worktree, "f".repeat(40), ["npm ci --ignore-scripts"], { run });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does nothing for an empty command list", async () => {
    const run = installer();
    expect(await ensureSetup(worktree, baseSha, [], { run })).toEqual({ status: "skipped" });
    expect(run).not.toHaveBeenCalled();
    expect(existsSync(path.join(worktree, SETUP_MARKER))).toBe(false);
  });

  it("stops at the first failing command, reports its output tail and writes no marker", async () => {
    const run = installer({ "bad cmd": 1 });
    const result = await ensureSetup(worktree, baseSha, ["npm ci", "bad cmd", "never"], { run });
    expect(result).toEqual({ status: "failed", cmd: "bad cmd", output: "ran bad cmd" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(existsSync(path.join(worktree, SETUP_MARKER))).toBe(false);
    // the next call tries again instead of trusting a half-done setup
    expect((await ensureSetup(worktree, baseSha, ["npm ci"], { run })).status).toBe("ran");
  });

  it("calls a command ended by a signal or exit code 130/143 an interruption, with no marker", async () => {
    const outputs: Array<{ exitCode: number; signal?: string }> = [{ signal: "SIGTERM", exitCode: 1 }, { exitCode: 143 }, { exitCode: 130 }];
    for (const extra of outputs) {
      const run = vi.fn<CommandRunner>(async () => ({ output: "", durationMs: 1, ...extra }));
      expect(await ensureSetup(worktree, baseSha, ["npm ci", "never"], { run })).toEqual({ status: "interrupted", cmd: "npm ci" });
      expect(run).toHaveBeenCalledTimes(1);
      expect(existsSync(path.join(worktree, SETUP_MARKER))).toBe(false);
    }
    // the next call runs the setup again
    expect((await ensureSetup(worktree, baseSha, ["npm ci"], { run: installer() })).status).toBe("ran");
  });

  it("calls a failure during shutdown an interruption, and a failure otherwise a failure", async () => {
    const run = installer({ "npm ci": 1 });
    expect(await ensureSetup(worktree, baseSha, ["npm ci"], { run, shuttingDown: () => true })).toEqual({
      status: "interrupted",
      cmd: "npm ci",
    });
    expect((await ensureSetup(worktree, baseSha, ["npm ci"], { run, shuttingDown: () => false })).status).toBe("failed");
    expect(existsSync(path.join(worktree, SETUP_MARKER))).toBe(false);
  });

  it("passes the timeout to the runner", async () => {
    const run = installer();
    await ensureSetup(worktree, baseSha, ["npm ci"], { run, timeoutMs: 1234 });
    expect(run.mock.calls[0]![2]).toBe(1234);
  });

  it("excludes the marker and node_modules through .git/info/exclude, never a tracked file", async () => {
    await ensureSetup(worktree, baseSha, ["npm ci"], { run: installer() });
    const exclude = path.resolve(worktree, sh(worktree, "rev-parse", "--git-path", "info/exclude"));
    const lines = readFileSync(exclude, "utf8").split("\n");
    expect(lines).toContain(`/${SETUP_MARKER}`);
    expect(lines).toContain("node_modules/");
    expect(sh(repo, "ls-files")).toBe("a.ts");
    expect(sh(worktree, "status", "--porcelain")).toBe("");
    await ensureSetup(worktree, "f".repeat(40), ["npm ci"], { run: installer() });
    expect(readFileSync(exclude, "utf8").split("\n").filter((line) => line === "node_modules/")).toHaveLength(1);
  });

  it("keeps the marker and node_modules out of changedFiles, diff scope and commits", async () => {
    mkdirSync(path.join(worktree, "sub", "node_modules"), { recursive: true });
    writeFileSync(path.join(worktree, "sub", "node_modules", "x.js"), "x");
    await ensureSetup(worktree, baseSha, ["npm ci"], { run: installer() });
    expect(await changedFiles(worktree, baseSha)).toEqual([]);
    writeFileSync(path.join(worktree, "a.ts"), "export const a = 2;\n");
    expect(await changedFiles(worktree, baseSha)).toEqual(["a.ts"]);
    const info = { key: "k1", attempt: 1, issueKey: "AX", rule: "r", summary: "s" };
    await commitWithTrailers(worktree, info);
    expect(sh(worktree, "show", "--name-only", "--format=", "HEAD")).toBe("a.ts");
  });
});

describe("setup artifacts", () => {
  it("recognizes the marker and node_modules at any depth", () => {
    expect(isSetupArtifact(SETUP_MARKER)).toBe(true);
    expect(isSetupArtifact("node_modules/x/index.js")).toBe(true);
    expect(isSetupArtifact("model-builder/node_modules/x.js")).toBe(true);
    expect(isSetupArtifact("src/node_modules_notes.ts")).toBe(false);
    expect(isSetupArtifact(`src/${SETUP_MARKER}`)).toBe(false);
  });

  it("does not count them as out-of-scope changes", () => {
    expect(assertDiffScope([SETUP_MARKER, "node_modules/a.js", "src/a.ts"], ["src/a.ts"])).toEqual({ ok: true, outside: [] });
    expect(assertDiffScope(["src/b.ts", "node_modules/a.js"], ["src/a.ts"])).toEqual({ ok: false, outside: ["src/b.ts"] });
  });
});
