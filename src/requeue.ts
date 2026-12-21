import { access, rm } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_CONFIG_FILE, loadConfig, type ProofShiftConfig, type TargetConfig } from "./config.js";
import { CrewLedger, localDate } from "./crew-log.js";
import { resetWorktree } from "./git.js";
import { requeue, type IssueRecord } from "./state.js";
import { CheckpointStore, Ledger, type LedgerEvent } from "./store.js";
import { DEFAULT_STATE_DIR } from "./tirion.js";
import { FileTriageStore, type TriageStore } from "./triage.js";
import { omegaCheckpointFile } from "./workflow.js";
import { worktreePathFor } from "./worktree-path.js";

export const REQUEUE_USAGE = 'usage: crew requeue <key> [<key>...] --reason "<text>" [--retriage]';
export const RETRIAGE_SUFFIX = " (retriage)";

/** Everything `requeue` touches. Tests replace all of it. */
export interface RequeueDeps {
  store: Pick<CheckpointStore, "load" | "save">;
  triageStore: TriageStore;
  ledger: { append(event: LedgerEvent): Promise<void> };
  /** Where the issue's worktree is (it may not exist). */
  worktreeFor(record: IssueRecord): string;
  exists(target: string): Promise<boolean>;
  resetWorktree(worktree: string, baseSha: string): Promise<void>;
  /** The saved Omega workflow checkpoint of the issue, so the next run starts the graph fresh. */
  omegaCheckpointFor(record: IssueRecord): string;
  removeFile(file: string): Promise<void>;
  now(): Date;
}

export interface RequeueArgs {
  keys: string[];
  reason: string;
  /** Do not save the operator's `fixer` decision, and drop a saved one: Triage decides again on the next start. */
  retriage?: boolean;
}

/** The arguments after `requeue`: one or more keys and a non-empty `--reason`. */
export function parseRequeueArgs(argv: readonly string[]): RequeueArgs {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: { reason: { type: "string" }, retriage: { type: "boolean", default: false } },
    allowPositionals: true,
  });
  const reason = values.reason?.trim() ?? "";
  if (positionals.length === 0) throw new Error(`requeue needs at least one issue key\n${REQUEUE_USAGE}`);
  if (reason === "") throw new Error(`requeue needs a --reason, so the ledger says why\n${REQUEUE_USAGE}`);
  return { keys: [...new Set(positionals)], reason, ...(values.retriage === true ? { retriage: true } : {}) };
}

async function refusedRecord(deps: RequeueDeps, key: string): Promise<IssueRecord> {
  const record = await deps.store.load(key);
  if (record === undefined) throw new Error(`${key}: no such issue`);
  if (record.state !== "REFUSED") throw new Error(`${key}: is ${record.state}; only a REFUSED issue can be requeued`);
  return record;
}

/** Back to the record's base: whatever Tirion left in the worktree is gone. A worktree that does not exist is made later. */
async function resetIfPresent(deps: RequeueDeps, record: IssueRecord): Promise<void> {
  const worktree = deps.worktreeFor(record);
  if (await deps.exists(worktree)) await deps.resetWorktree(worktree, record.baseSha);
}

/** An operator who requeues has decided (Triage is not asked again); with `--retriage` Triage is asked again. */
async function settleTriage(deps: RequeueDeps, key: string, reason: string, retriage: boolean): Promise<void> {
  if (retriage) return deps.triageStore.delete(key);
  await deps.triageStore.save(key, { route: "fixer", reason: `requeued by operator: ${reason}` });
}

async function requeueOne(deps: RequeueDeps, record: IssueRecord, reason: string, retriage: boolean): Promise<void> {
  await resetIfPresent(deps, record);
  await deps.removeFile(deps.omegaCheckpointFor(record));
  const queued = requeue(record, reason, deps.now());
  await settleTriage(deps, record.key, reason, retriage);
  await deps.store.save(queued);
  await deps.ledger.append({
    ts: deps.now().toISOString(),
    agent: "operator",
    key: record.key,
    kind: "requeued",
    detail: retriage ? `${reason}${RETRIAGE_SUFFIX}` : reason,
  });
}

/**
 * Moves each `REFUSED` issue back to `QUEUED` with `attempt` 0, resets its worktree to the record's base and
 * logs a `requeued` event with the operator's reason. Every key is checked first: one bad key changes nothing.
 */
export async function requeueIssues(
  deps: RequeueDeps,
  keys: readonly string[],
  reason: string,
  retriage = false,
): Promise<string[]> {
  const records: IssueRecord[] = [];
  const problems: string[] = [];
  for (const key of keys) {
    try {
      records.push(await refusedRecord(deps, key));
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (problems.length > 0) throw new Error(`nothing was requeued:\n${problems.map((line) => `  - ${line}`).join("\n")}`);
  for (const record of records) await requeueOne(deps, record, reason, retriage);
  return records.map((record) => record.key);
}

function pathExists(target: string): Promise<boolean> {
  return access(target).then(
    () => true,
    () => false,
  );
}

/** The record's target from the config; a target the config no longer has uses the default worktree path. */
function targetOf(config: ProofShiftConfig | undefined, record: IssueRecord): Pick<TargetConfig, "name" | "worktree_dir"> {
  return config?.targets.find((target) => target.name === record.target) ?? { name: record.target };
}

/** The config at `<projectRoot>/proofshift.yml`, or undefined when there is none (the default worktree paths then apply). */
async function loadProjectConfig(projectRoot: string): Promise<ProofShiftConfig | undefined> {
  const file = path.join(projectRoot, DEFAULT_CONFIG_FILE);
  return (await pathExists(file)) ? loadConfig(file) : undefined;
}

/** The real stores and git for the project at `projectRoot`; `config` tells where each target's worktrees are. */
export function createRequeueDeps(
  projectRoot: string,
  print: (line: string) => void,
  now: () => Date = () => new Date(),
  config?: ProofShiftConfig,
): RequeueDeps {
  const stateDir = path.join(projectRoot, DEFAULT_STATE_DIR);
  const store = new CheckpointStore(path.join(stateDir, "checkpoints"));
  return {
    store,
    triageStore: new FileTriageStore(path.join(stateDir, "triage")),
    ledger: new CrewLedger({
      sink: new Ledger(projectRoot, localDate(now())),
      print,
      lookup: (key) => store.load(key),
    }),
    worktreeFor: (record) => worktreePathFor(projectRoot, targetOf(config, record), record.key),
    exists: pathExists,
    resetWorktree,
    omegaCheckpointFor: (record) => omegaCheckpointFile(stateDir, record.key),
    removeFile: (file) => rm(file, { force: true }),
    now,
  };
}

/** `crew requeue <key>... --reason "<text>" [--retriage]`. */
export async function requeueCommand(argv: readonly string[], deps?: RequeueDeps): Promise<void> {
  const { keys, reason, retriage } = parseRequeueArgs(argv);
  const print = (line: string): void => console.log(line);
  const real = deps ?? createRequeueDeps(process.cwd(), print, undefined, await loadProjectConfig(process.cwd()));
  const done = await requeueIssues(real, keys, reason, retriage === true);
  print(`requeued ${done.length} issue(s): ${done.join(", ")}`);
}
