import { parseArgs } from "node:util";
import { parseTriageMode, positiveNumber } from "./cli.js";
import { KILL_STATES, type KillState } from "./plug-verdict.js";
import type { TriageMode } from "./triage.js";

export const DEFAULT_ISSUES = 3;
export const PLUG_USAGE =
  "usage: plug-test [--config proofshift.yml] [--target <name>] [--issues 3] [--at TIRION_RUNNING|LOCAL_VERIFIED|PR_OPEN|SONAR_PENDING] [--seed N] [--triage model|rules] [--hours <n>] [--fixture] [--keep]";

export interface PlugArgs {
  config: string;
  target?: string;
  issues: number;
  at?: KillState;
  seed?: number;
  /** Passed to both crew launches when given; the crew's own default (model) applies otherwise. */
  triage?: TriageMode;
  /** Passed to both crew launches when given. */
  hours?: number;
  fixture: boolean;
  keep: boolean;
}

/** The triage mode the crew will use: the flag, or the crew's default. */
export function triageUsed(args: Pick<PlugArgs, "triage">): TriageMode {
  return args.triage ?? "model";
}

/** The crew's command-line flags; `--triage` and `--hours` appear only when given. Both launches use this list. */
export function crewFlags(config: string, target: string, issues: number, extra: Pick<PlugArgs, "triage" | "hours"> = {}): string[] {
  return [
    "--config",
    config,
    "--target",
    target,
    "--max-issues",
    String(issues),
    ...(extra.triage === undefined ? [] : ["--triage", extra.triage]),
    ...(extra.hours === undefined ? [] : ["--hours", String(extra.hours)]),
  ];
}

function integer(name: string, value: string, min: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min) throw new Error(`--${name} must be an integer >= ${min}, got "${value}"`);
  return parsed;
}

function killState(value: string): KillState {
  const found = KILL_STATES.find((state) => state === value);
  if (found === undefined) throw new Error(`--at must be one of ${KILL_STATES.join(", ")}, got "${value}"`);
  return found;
}

/** The arguments after `npm run plug-test --`. Throws a readable error on anything unknown or malformed. */
export function parsePlugArgs(argv: readonly string[]): PlugArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      config: { type: "string" },
      target: { type: "string" },
      issues: { type: "string" },
      at: { type: "string" },
      seed: { type: "string" },
      triage: { type: "string" },
      hours: { type: "string" },
      fixture: { type: "boolean", default: false },
      keep: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  return {
    config: values.config ?? "proofshift.yml",
    ...(values.target === undefined ? {} : { target: values.target }),
    issues: values.issues === undefined ? DEFAULT_ISSUES : integer("issues", values.issues, 1),
    ...(values.at === undefined ? {} : { at: killState(values.at) }),
    ...(values.seed === undefined ? {} : { seed: integer("seed", values.seed, 0) }),
    ...(values.triage === undefined ? {} : { triage: parseTriageMode(values.triage) }),
    ...(values.hours === undefined ? {} : { hours: positiveNumber("hours", values.hours, false) }),
    fixture: values.fixture,
    keep: values.keep,
  };
}

/** A small seeded generator (mulberry32): the same seed always picks the same state. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface KillPlan {
  at: KillState;
  seed: number;
  /** True when the seed was made up because none was given. */
  seedGenerated: boolean;
}

/** `--at` if given, else a state picked with `--seed` (a fresh seed when there is none; it is reported). */
export function planKill(args: Pick<PlugArgs, "at" | "seed">, freshSeed: () => number): KillPlan {
  const seedGenerated = args.seed === undefined;
  const seed = args.seed ?? freshSeed();
  const at = args.at ?? KILL_STATES[Math.floor(seededRandom(seed)() * KILL_STATES.length)] ?? "TIRION_RUNNING";
  return { at, seed, seedGenerated };
}
