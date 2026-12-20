import { access, rm } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { CrewLedger, localDate } from "./crew-log.js";
import { resetWorktree } from "./git.js";
import { requeue, type IssueRecord } from "./state.js";
import { CheckpointStore, Ledger, type LedgerEvent } from "./store.js";
import { DEFAULT_STATE_DIR } from "./tirion.js";
import { FileTriageStore, type TriageStore } from "./triage.js";
import { omegaCheckpointFile } from "./workflow.js";

export const REQUEUE_USAGE = 'usage: crew requeue <key> [<key>...] --reason "<text>"';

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
}

/** The arguments after `requeue`: one or more keys and a non-empty `--reason`. */
export function parseRequeueArgs(argv: readonly string[]): RequeueArgs {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: { reason: { type: "string" } },
    allowPositionals: true,
  });
  const reason = values.reason?.trim() ?? "";
  if (positionals.length === 0) throw new Error(`requeue needs at least one issue key\n${REQUEUE_USAGE}`);
  if (reason === "") throw new Error(`requeue needs a --reason, so the ledger says why\n${REQUEUE_USAGE}`);
  return { keys: [...new Set(positionals)], reason };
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

async function requeueOne(deps: RequeueDeps, record: IssueRecord, reason: string): Promise<void> {
  await resetIfPresent(deps, record);
  await deps.removeFile(deps.omegaCheckpointFor(record));
  const queued = requeue(record, reason, deps.now());
  // An operator who requeues has decided: Triage is not asked again (and cannot refuse it a second time).
  await deps.triageStore.save(record.key, { route: "fixer", reason: `requeued by operator: ${reason}` });
  await deps.store.save(queued);
  await deps.ledger.append({
    ts: deps.now().toISOString(),
    agent: "operator",
    key: record.key,
    kind: "requeued",
    detail: reason,
  });
}

/**
 * Moves each `REFUSED` issue back to `QUEUED` with `attempt` 0, resets its worktree to the record's base and
 * logs a `requeued` event with the operator's reason. Every key is checked first: one bad key changes nothing.
 */
export async function requeueIssues(deps: RequeueDeps, keys: readonly string[], reason: string): Promise<string[]> {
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
  for (const record of records) await requeueOne(deps, record, reason);
  return records.map((record) => record.key);
}

function pathExists(target: string): Promise<boolean> {
  return access(target).then(
    () => true,
    () => false,
  );
}

/** The real stores and git for the project at `projectRoot`. */
export function createRequeueDeps(projectRoot: string, print: (line: string) => void, now: () => Date = () => new Date()): RequeueDeps {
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
    worktreeFor: (record) => path.join(stateDir, "worktrees", record.target, record.key),
    exists: pathExists,
    resetWorktree,
    omegaCheckpointFor: (record) => omegaCheckpointFile(stateDir, record.key),
    removeFile: (file) => rm(file, { force: true }),
    now,
  };
}

/** `crew requeue <key>... --reason "<text>"`. */
export async function requeueCommand(argv: readonly string[], deps?: RequeueDeps): Promise<void> {
  const { keys, reason } = parseRequeueArgs(argv);
  const print = (line: string): void => console.log(line);
  const done = await requeueIssues(deps ?? createRequeueDeps(process.cwd(), print), keys, reason);
  print(`requeued ${done.length} issue(s): ${done.join(", ")}`);
}
