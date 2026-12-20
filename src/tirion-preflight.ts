import { execFile } from "node:child_process";
import { buildTirionEnv } from "./tirion.js";

export const PREFLIGHT_TIMEOUT_MS = 30_000;
export const DEFAULT_TIRION_COMMAND = "tirion";

export interface PreflightRun {
  timeoutMs: number;
  env: Record<string, string>;
}

/** Runs `file args` and rejects when it cannot start, times out or exits non-zero. Injected in tests. */
export type PreflightRunner = (file: string, args: readonly string[], options: PreflightRun) => Promise<void>;

export const defaultPreflightRunner: PreflightRunner = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { timeout: options.timeoutMs, env: options.env, windowsHide: true }, (error) =>
      error === null ? resolve() : reject(error),
    );
  });

interface ExecFailure {
  code?: number | string;
  killed?: boolean;
  signal?: string | null;
  message?: string;
}

/** One short reason for a failed `tirion --version`. */
export function describePreflightFailure(command: string, error: unknown, timeoutMs: number): string {
  const failure = (typeof error === "object" && error !== null ? error : {}) as ExecFailure;
  if (failure.code === "ENOENT") return `${command} was not found on PATH`;
  if (failure.killed === true || failure.signal === "SIGTERM") return `${command} --version timed out after ${timeoutMs / 1000}s`;
  if (typeof failure.code === "number") return `${command} --version exited with code ${failure.code}`;
  return failure.message ?? String(error);
}

export interface PreflightOptions {
  /** The command `runTirion` will start; `tirion` when unset. */
  command?: string;
  run?: PreflightRunner;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

/**
 * Can the Tirion command run? Resolves it the way `runTirion` does (the same command, the same environment,
 * `PATH` included) and runs `--version`. Returns why it cannot, or undefined when it can.
 */
export async function checkTirionRunnable(options: PreflightOptions = {}): Promise<string | undefined> {
  const command = options.command ?? DEFAULT_TIRION_COMMAND;
  const timeoutMs = options.timeoutMs ?? PREFLIGHT_TIMEOUT_MS;
  const run = options.run ?? defaultPreflightRunner;
  try {
    await run(command, ["--version"], { timeoutMs, env: buildTirionEnv(options.env ?? process.env) });
    return undefined;
  } catch (error) {
    return describePreflightFailure(command, error, timeoutMs);
  }
}
