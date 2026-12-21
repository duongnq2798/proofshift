import path from "node:path";
import type { TargetConfig } from "./config.js";
import { DEFAULT_STATE_DIR } from "./tirion.js";

type WorktreeTarget = Pick<TargetConfig, "name" | "workdir" | "worktree_dir">;

/** The clone of the target repo: its `workdir`, or `.proofshift/repos/<target>`. A relative path is under the project root. */
export function repoDirFor(projectRoot: string, target: Pick<TargetConfig, "name" | "workdir">): string {
  return path.resolve(projectRoot, target.workdir ?? path.join(DEFAULT_STATE_DIR, "repos", target.name));
}

/** The directory holding one worktree per key: `worktree_dir`, or `.proofshift/worktrees/<target>`. */
export function worktreeRootFor(projectRoot: string, target: Pick<TargetConfig, "name" | "worktree_dir">): string {
  if (target.worktree_dir !== undefined) return path.resolve(projectRoot, target.worktree_dir);
  return path.resolve(projectRoot, DEFAULT_STATE_DIR, "worktrees", target.name);
}

/** The one place a worktree path is built: `<worktree root of the target>/<key>`. */
export function worktreePathFor(projectRoot: string, target: Pick<TargetConfig, "name" | "worktree_dir">, key: string): string {
  return path.join(worktreeRootFor(projectRoot, target), key);
}

/** True when `child` is `parent` or lies below it. */
export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  const outside = relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  return !outside;
}

/**
 * The root of the sandbox Tirion runs under for this target: the project root when the worktrees are inside it
 * (the default `.proofshift/worktrees/<target>`), else the target's own worktree root. Never wider than that:
 * one target's sandbox does not reach another target's worktrees.
 */
export function sandboxRootFor(projectRoot: string, target: Pick<TargetConfig, "name" | "worktree_dir">): string {
  const root = path.resolve(projectRoot);
  const worktrees = worktreeRootFor(root, target);
  return isInside(root, worktrees) ? root : worktrees;
}

/**
 * The error for a `worktree_dir` inside the target's own clone, or undefined. The config does not know the project
 * root, so both paths resolve against the working directory, which is the project root for the crew.
 */
export function worktreeDirProblem(target: WorktreeTarget): string | undefined {
  if (target.worktree_dir === undefined) return undefined;
  const base = process.cwd();
  const worktrees = worktreeRootFor(base, target);
  const repo = repoDirFor(base, target);
  if (!isInside(repo, worktrees)) return undefined;
  return `target "${target.name}": worktree_dir "${target.worktree_dir}" is inside the target's own repo clone (${target.workdir ?? "the default clone"}); pick a directory outside it`;
}
