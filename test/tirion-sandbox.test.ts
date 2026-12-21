import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tirionDepsForTarget } from "../src/crew-wiring.js";
import type { TargetConfig } from "../src/config.js";
import { createTirionDeps, runTirion } from "../src/tirion.js";
import { worktreePathFor } from "../src/worktree-path.js";

// These use the real LocalSandbox and the real supervisor: the check that refused every Express run is Omega's.

let base: string;
let projectRoot: string;
let command: string;

const express = { name: "express", worktree_dir: "../crew-worktrees/express" } as TargetConfig;
const timber = { name: "timber" } as TargetConfig;

async function worktree(target: TargetConfig, key: string): Promise<string> {
  const dir = worktreePathFor(projectRoot, target, key);
  await mkdir(dir, { recursive: true });
  return dir;
}

function run(target: TargetConfig, dir: string, deps = tirionDepsForTarget(createTirionDeps(projectRoot), projectRoot, target)) {
  return runTirion(
    { worktree: dir, sessionId: "ps-abc", resultFile: ".proofshift/tirion/abc.json", task: "t", projectRoot, command, parentEnv: { PATH: process.env["PATH"] ?? "" } },
    deps,
  );
}

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "ps-sandbox-"));
  projectRoot = path.join(base, "proofshift");
  await mkdir(projectRoot);
  command = path.join(base, "fake-tirion.sh");
  await writeFile(command, "#!/bin/sh\nexit 0\n");
  await chmod(command, 0o755);
});

afterEach(() => rm(base, { recursive: true, force: true }));

describe("the Tirion sandbox and worktree_dir", () => {
  it("accepts a worktree outside the project root when the target's worktree_dir says so", async () => {
    const result = await run(express, await worktree(express, "k1"));
    expect(result).toMatchObject({ class: "ok", exitCode: 0 });
  });

  it("still accepts a default worktree inside the project root", async () => {
    expect((await run(timber, await worktree(timber, "k1"))).class).toBe("ok");
  });

  it("is what the project-root sandbox refused: never started, sandbox error, no cost", async () => {
    const dir = await worktree(express, "k1");
    const result = await run(express, dir, createTirionDeps(projectRoot));
    expect(result).toMatchObject({ class: "not_started", usdMicros: 0 });
    expect(result.notStartedDetail).toMatch(/^Sandbox path escapes root/);
  });

  it("does not reach another target's worktrees", async () => {
    const other = { name: "other", worktree_dir: "../crew-worktrees/other" } as TargetConfig;
    const result = await run(express, await worktree(other, "k1"));
    expect(result.class).toBe("not_started");
  });
});
