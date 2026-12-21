import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { DEFAULT_CONFIG_FILE, loadConfig } from "./config.js";
import { runCrew } from "./crew.js";
import type { TriageMode } from "./triage.js";
import { createCrewDeps, type CrewOverrides } from "./crew-wiring.js";
import { noteCommand } from "./note.js";
import { applyConnectAttemptTimeout } from "./net.js";
import { requeueCommand } from "./requeue.js";
import { describeError } from "./retry.js";

export { DEFAULT_CONFIG_FILE };
export const DEFAULT_HOURS = 7;

export interface CrewArgs {
  config: string;
  hours: number;
  target?: string;
  maxIssues?: number;
  dryRun: boolean;
  verifyAll: boolean;
  triage: TriageMode;
  /** Stay on shift until the deadline, idling between scouts. */
  stay?: boolean;
}

export const USAGE =
  "usage: crew [--config proofshift.yml] [--hours 7] [--target <name>] [--max-issues N] [--dry-run] [--verify-all] [--triage model|rules] [--stay]\n" +
  '       crew requeue <key> [<key>...] --reason "<text>" [--retriage]\n' +
  '       crew note --about <ISO time> "<text>"';

export function positiveNumber(name: string, value: string, integer: boolean): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || (integer && !Number.isInteger(parsed))) {
    throw new Error(`--${name} must be a positive ${integer ? "integer" : "number"}, got "${value}"`);
  }
  return parsed;
}

export function parseTriageMode(value: string | undefined): TriageMode {
  if (value === undefined || value === "model" || value === "rules") return value ?? "model";
  throw new Error(`--triage must be "model" or "rules", got "${value}"`);
}

/** The arguments after `crew`. Throws a readable error on anything unknown or malformed. */
export function parseCrewArgs(argv: readonly string[]): CrewArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      config: { type: "string" },
      hours: { type: "string" },
      target: { type: "string" },
      "max-issues": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "verify-all": { type: "boolean", default: false },
      stay: { type: "boolean", default: false },
      triage: { type: "string" },
    },
    allowPositionals: false,
  });
  return {
    config: values.config ?? DEFAULT_CONFIG_FILE,
    hours: values.hours === undefined ? DEFAULT_HOURS : positiveNumber("hours", values.hours, false),
    ...(values.target === undefined ? {} : { target: values.target }),
    ...(values["max-issues"] === undefined ? {} : { maxIssues: positiveNumber("max-issues", values["max-issues"], true) }),
    dryRun: values["dry-run"],
    verifyAll: values["verify-all"],
    triage: parseTriageMode(values.triage),
    ...(values.stay ? { stay: true } : {}),
  };
}

/** First signal: stop picking new work and let the issue in flight finish. Second signal: leave now. */
function installSignalHandlers(print: (line: string) => void): () => boolean {
  let stopping = false;
  const handler = (signal: NodeJS.Signals): void => {
    if (stopping) {
      print(`${signal} again: exiting now; reconcile picks the in-flight issue up on the next start`);
      process.exit(130);
    }
    stopping = true;
    print(`${signal}: no new work will start; the issue in flight is allowed to finish`);
  };
  process.on("SIGINT", handler);
  process.on("SIGTERM", handler);
  return () => stopping;
}

/** `crew`. The plug-test fixture calls it with `overrides` that swap Sonar, `gh` and Tirion for fakes. */
export async function crewCommand(argv: readonly string[], overrides?: CrewOverrides): Promise<void> {
  // `npm run crew -- requeue <key>... --reason "..."`: the operator's way out of REFUSED.
  if (argv[0] === "requeue") return requeueCommand(argv.slice(1));
  // `npm run crew -- note --about <ISO time> "<text>"`: why a run was stopped, without rewriting the ledger.
  if (argv[0] === "note") return noteCommand(argv.slice(1));
  const args = parseCrewArgs(argv);
  if (existsSync(".env")) process.loadEnvFile(".env");
  const print = (line: string): void => console.log(line);
  const config = await loadConfig(args.config);
  const deps = await createCrewDeps({
    config,
    projectRoot: process.cwd(),
    env: process.env,
    print,
    shouldStop: installSignalHandlers(print),
    dryRun: args.dryRun,
    verifyAll: args.verifyAll,
    triage: args.triage,
    ...(overrides === undefined ? {} : { overrides }),
    ...(args.target === undefined ? {} : { targetName: args.target }),
  });
  const summary = await runCrew(deps, {
    hours: args.hours,
    dryRun: args.dryRun,
    ...(args.stay === true ? { stay: true } : {}),
    ...(args.maxIssues === undefined ? {} : { maxIssues: args.maxIssues }),
  });
  print(`crew stopped: ${summary.stopReason} (${summary.issuesRun} issue(s) run)`);
  if (summary.stopReason === "preflight") throw new Error("Tirion is not runnable; fix it and start the crew again (nothing was changed)");
}

const COMMANDS: Record<string, (argv: readonly string[]) => Promise<void>> = {
  crew: (argv) => crewCommand(argv),
  requeue: (argv) => requeueCommand(argv),
  note: (argv) => noteCommand(argv),
};

export async function main(argv: readonly string[]): Promise<number> {
  // Before any network call, for every subcommand: Node's 250 ms happy-eyeballs attempt timeout is too short here.
  applyConnectAttemptTimeout(process.env);
  const [command, ...rest] = argv;
  const run = command === undefined ? undefined : COMMANDS[command];
  if (run === undefined) {
    console.error(`unknown command "${command ?? ""}"; commands: ${Object.keys(COMMANDS).join(", ")}\n${USAGE}`);
    return 2;
  }
  try {
    await run(rest);
    return 0;
  } catch (error) {
    console.error(`error: ${describeError(error)}`);
    return 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(path.resolve(entry)).href) {
  if (existsSync(".env")) process.loadEnvFile(".env"); // so `PROOFSHIFT_CONNECT_ATTEMPT_MS` can live there
  process.exitCode = await main(process.argv.slice(2));
}
