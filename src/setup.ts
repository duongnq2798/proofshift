import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gitOutput, SETUP_MARKER } from "./git.js";
import { defaultCommandRunner, outputTail, VERIFY_TIMEOUT_MS, wasInterrupted, type CommandRunner } from "./verify.js";

/** Lines added to the worktree's `.git/info/exclude`, so the marker and installed dependencies never reach a commit. */
export const SETUP_EXCLUDES = [`/${SETUP_MARKER}`, "node_modules/"] as const;

export type SetupResult =
  | { status: "ran"; commands: number }
  | { status: "skipped" }
  /** A signal ended a command: no marker was written, and the next call runs the setup again. */
  | { status: "interrupted"; cmd: string }
  | { status: "failed"; cmd: string; output: string };

export interface SetupOptions {
  /** Defaults to the verify runner. */
  run?: CommandRunner;
  /** Defaults to the verify timeout. */
  timeoutMs?: number;
  /** True while the crew shuts down: a command that fails then was cut short, so it is an interruption. */
  shuttingDown?: () => boolean;
}

/** A short digest of the commands, so a changed `setup` list runs again. */
export function hashCommands(commands: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(commands)).digest("hex").slice(0, 16);
}

async function readMarker(file: string): Promise<{ baseSha?: unknown; commandsHash?: unknown } | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as { baseSha?: unknown; commandsHash?: unknown };
  } catch {
    return undefined;
  }
}

/** Adds `lines` to the worktree's exclude file (git keeps it in the common git dir) unless they are already there. */
export async function excludeFromGit(worktree: string, lines: readonly string[]): Promise<void> {
  const relative = (await gitOutput(worktree, ["rev-parse", "--git-path", "info/exclude"])).trim();
  const file = path.resolve(worktree, relative);
  let existing = "";
  try {
    existing = await readFile(file, "utf8");
  } catch {
    await mkdir(path.dirname(file), { recursive: true });
  }
  const have = new Set(existing.split("\n").map((line) => line.trim()));
  const missing = lines.filter((line) => !have.has(line));
  if (missing.length === 0) return;
  const prefix = existing === "" || existing.endsWith("\n") ? "" : "\n";
  await appendFile(file, `${prefix}${missing.join("\n")}\n`, "utf8");
}

/**
 * Runs the target's `setup` commands in the worktree, once per base sha and command list: a marker file
 * with both skips the next call. The marker is excluded through `.git/info/exclude`, never a tracked file.
 * Stops at the first failing command and returns its output tail. A command ended by a signal (or failing while
 * the crew shuts down) is `interrupted`, not `failed`; it writes no marker.
 */
export async function ensureSetup(
  worktree: string,
  baseSha: string,
  commands: readonly string[],
  options: SetupOptions = {},
): Promise<SetupResult> {
  if (commands.length === 0) return { status: "skipped" };
  const markerFile = path.join(worktree, SETUP_MARKER);
  const commandsHash = hashCommands(commands);
  const marker = await readMarker(markerFile);
  if (marker?.baseSha === baseSha && marker.commandsHash === commandsHash) return { status: "skipped" };
  await excludeFromGit(worktree, SETUP_EXCLUDES);
  const run = options.run ?? defaultCommandRunner;
  for (const cmd of commands) {
    const out = await run(cmd, worktree, options.timeoutMs ?? VERIFY_TIMEOUT_MS);
    if (wasInterrupted(out) || (out.exitCode !== 0 && options.shuttingDown?.() === true)) {
      return { status: "interrupted", cmd };
    }
    if (out.exitCode !== 0) return { status: "failed", cmd, output: outputTail(out.output) };
  }
  await writeFile(markerFile, `${JSON.stringify({ baseSha, commandsHash }, null, 2)}\n`, "utf8");
  return { status: "ran", commands: commands.length };
}
