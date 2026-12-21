import path from "node:path";
import { describe, expect, it } from "vitest";
import { repoDirFor, sandboxRootFor, worktreePathFor, worktreeRootFor } from "../src/worktree-path.js";

const ROOT = path.resolve("/tmp/ps-project");

describe("worktreePathFor", () => {
  it("defaults to .proofshift/worktrees/<target>/<key>", () => {
    expect(worktreePathFor(ROOT, { name: "timber" }, "k1")).toBe(path.join(ROOT, ".proofshift", "worktrees", "timber", "k1"));
  });

  it("resolves a relative worktree_dir against the project root", () => {
    expect(worktreePathFor(ROOT, { name: "express", worktree_dir: "../wt/express" }, "k1")).toBe(path.resolve(ROOT, "../wt/express/k1"));
    expect(worktreeRootFor(ROOT, { name: "express", worktree_dir: "wt" })).toBe(path.join(ROOT, "wt"));
  });

  it("uses an absolute worktree_dir as it is", () => {
    const dir = path.resolve("/var/ps-worktrees/express");
    expect(worktreePathFor(ROOT, { name: "express", worktree_dir: dir }, "k1")).toBe(path.join(dir, "k1"));
  });
});

describe("repoDirFor", () => {
  it("is the workdir, or .proofshift/repos/<target>", () => {
    expect(repoDirFor(ROOT, { name: "a", workdir: "clones/a" })).toBe(path.join(ROOT, "clones", "a"));
    expect(repoDirFor(ROOT, { name: "a" })).toBe(path.join(ROOT, ".proofshift", "repos", "a"));
  });
});

describe("sandboxRootFor", () => {
  it("is the project root while the worktrees are inside it", () => {
    expect(sandboxRootFor(ROOT, { name: "timber" })).toBe(ROOT);
    expect(sandboxRootFor(ROOT, { name: "timber", worktree_dir: "wt/timber" })).toBe(ROOT);
  });

  it("is the target's own worktree root when worktree_dir is outside the project root, and no wider", () => {
    expect(sandboxRootFor(ROOT, { name: "express", worktree_dir: "../crew-worktrees/express" })).toBe(path.resolve(ROOT, "../crew-worktrees/express"));
    const dir = path.resolve("/var/ps-worktrees/express");
    expect(sandboxRootFor(ROOT, { name: "express", worktree_dir: dir })).toBe(dir);
  });

  it("treats a sibling whose name starts like the project root as outside", () => {
    expect(sandboxRootFor(ROOT, { name: "x", worktree_dir: "../ps-project-wt/x" })).toBe(path.resolve(ROOT, "../ps-project-wt/x"));
  });
});
