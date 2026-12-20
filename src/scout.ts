import { isRefusedPath, type TargetConfig } from "./config.js";
import { branchFor, issueKey } from "./git.js";
import type { RecordStore } from "./memory-store.js";
import { retireRecord, supersededBy } from "./retire.js";
import type { IssueQuery, SonarIssue } from "./sonar.js";
import { isTerminal, transition, type IssueRecord } from "./state.js";
import type { LedgerEvent } from "./store.js";

export const REFUSE_PATHS_REASON = "refuse_paths";

/** The one Sonar call Scout makes. */
export interface ScoutSonar {
  searchIssues(project: string, query: IssueQuery): Promise<SonarIssue[]>;
}

/** The git facts a key needs: the base commit and the blob of the file at that commit. */
export interface ScoutGit {
  baseSha(): Promise<string>;
  blobSha(baseSha: string, filePath: string): Promise<string>;
}

/**
 * What Scout needs to avoid reading a stale analysis: SonarQube's latest analysed revision of the base branch,
 * polled until it equals the tip of `origin/<base_branch>`. Unset in a dry run, which never fetches.
 */
export interface AnalysisWait {
  source: { getLatestAnalysisRevision(project: string): Promise<string | undefined> };
  pollMs: number;
  timeoutMs: number;
  sleep(ms: number): Promise<void>;
}

export interface ScoutDeps {
  target: TargetConfig;
  sonar: ScoutSonar;
  git: ScoutGit;
  store: RecordStore;
  ledger: { append(event: LedgerEvent): Promise<void> };
  /** When set, Scout scans only once SonarQube has analysed the tip of the base branch. */
  analysis?: AnalysisWait;
  /** Closes the open PR of a branch (a retired record's), never deleting the branch. */
  closePr(branch: string, comment: string): Promise<unknown>;
  now: () => Date;
}

export interface ScoutResult {
  /** Records created as QUEUED. */
  queued: IssueRecord[];
  /** Records created as REFUSED because the path is in `refuse_paths`. */
  refused: IssueRecord[];
  /** Older unfinished records of an issue that has a newer key: retired as REFUSED, their PRs closed. */
  superseded: IssueRecord[];
  /** What `assertOneLivePerIssue` found broken at the end of the scan; empty when the invariant holds. */
  violations: string[];
  /** Issues whose key already has a record: left exactly as they are. */
  known: number;
  /** Issues whose file could not be read at the base commit, so no key exists. */
  unresolved: number;
  /** Everything Sonar returned (the crew keeps it for the prompts). */
  issues: SonarIssue[];
  /** Set when the scan was skipped because SonarQube had not analysed this base commit in time. */
  deferredFor?: string;
}

function newRecord(target: TargetConfig, issue: SonarIssue, key: string, baseSha: string): IssueRecord {
  return {
    key,
    target: target.name,
    sonarIssueKey: issue.key,
    rule: issue.rule,
    severity: issue.severity,
    filePath: issue.filePath,
    line: issue.line ?? 0,
    baseSha,
    state: "QUEUED",
    attempt: 0,
    tirionSessionId: `ps-${key}`,
    branch: branchFor(key),
    history: [],
  };
}

async function keyFor(deps: ScoutDeps, issue: SonarIssue, baseSha: string): Promise<string | undefined> {
  try {
    return issueKey(issue.key, issue.filePath, await deps.git.blobSha(baseSha, issue.filePath));
  } catch {
    return undefined; // the file is not at the base commit; nothing to fix there
  }
}

async function admit(deps: ScoutDeps, issue: SonarIssue, key: string, baseSha: string): Promise<IssueRecord> {
  const queued = newRecord(deps.target, issue, key, baseSha);
  if (!isRefusedPath(deps.target, issue.filePath)) {
    await deps.store.save(queued);
    await deps.ledger.append({
      ts: deps.now().toISOString(),
      agent: "scout",
      key,
      kind: "queued",
      detail: issue.message,
    });
    return queued;
  }
  // One write: the record is never visible as QUEUED, so a crash cannot let a refused path through.
  const refused = transition(queued, "REFUSED", REFUSE_PATHS_REASON, deps.now());
  await deps.store.save(refused);
  await deps.ledger.append({
    ts: deps.now().toISOString(),
    agent: "scout",
    key,
    from: "QUEUED",
    to: "REFUSED",
    kind: "transition",
    detail: REFUSE_PATHS_REASON,
  });
  return refused;
}

// ------------------------------------------------- one live record per issue

function unfinishedOf(records: readonly IssueRecord[], target: string): IssueRecord[] {
  return records.filter((record) => record.target === target && !isTerminal(record.state));
}

function groupByIssue(records: readonly IssueRecord[]): Map<string, IssueRecord[]> {
  const groups = new Map<string, IssueRecord[]>();
  for (const record of records) {
    groups.set(record.sonarIssueKey, [...(groups.get(record.sonarIssueKey) ?? []), record]);
  }
  return groups;
}

/**
 * The invariant: at most one unfinished record per `sonarIssueKey`. Returns one line per issue that breaks it
 * (empty when it holds). The key hashes the file's blob, so a changed file gives a new key for the same issue;
 * only this check stops both from running.
 */
export async function assertOneLivePerIssue(store: Pick<RecordStore, "listUnfinished">): Promise<string[]> {
  const groups = groupByIssue(await store.listUnfinished());
  return [...groups]
    .filter(([, records]) => records.length > 1)
    .map(([issueKey, records]) => `${issueKey}: ${records.length} unfinished records (${records.map((r) => r.key).join(", ")})`);
}

async function retireOlder(deps: ScoutDeps, record: IssueRecord, newKey: string): Promise<IssueRecord> {
  return retireRecord(record, supersededBy(newKey), deps, "scout");
}

/** The issue's current key names the live record: every other unfinished record of the issue is older. */
async function supersedeBy(deps: ScoutDeps, issueKey: string, currentKey: string): Promise<IssueRecord[]> {
  const older = unfinishedOf(await deps.store.listUnfinished(), deps.target.name).filter(
    (record) => record.sonarIssueKey === issueKey && record.key !== currentKey,
  );
  const retired: IssueRecord[] = [];
  for (const record of older) retired.push(await retireOlder(deps, record, currentKey));
  return retired;
}

/** When did work on the record start? A record that has not started yet counts as the newest. */
function startedAt(record: IssueRecord): number {
  const first = record.history[0];
  return first === undefined ? Number.MAX_SAFE_INTEGER : Date.parse(first.at);
}

function newestFirst(a: IssueRecord, b: IssueRecord): number {
  return startedAt(b) - startedAt(a) || b.key.localeCompare(a.key);
}

/**
 * Issues that Sonar no longer lists, so no scan names a current key for them: when more than one record
 * is still unfinished, keep the one whose work started last.
 */
async function settleStragglers(deps: ScoutDeps): Promise<IssueRecord[]> {
  const groups = groupByIssue(unfinishedOf(await deps.store.listUnfinished(), deps.target.name));
  const retired: IssueRecord[] = [];
  for (const records of groups.values()) {
    const [keep, ...older] = [...records].sort(newestFirst);
    if (keep === undefined) continue;
    for (const record of older) retired.push(await retireOlder(deps, record, keep.key));
  }
  return retired;
}

async function checkInvariant(deps: ScoutDeps): Promise<string[]> {
  const violations = await assertOneLivePerIssue(deps.store);
  for (const violation of violations) {
    await deps.ledger.append({
      ts: deps.now().toISOString(),
      agent: "scout",
      kind: "error",
      detail: `invariant broken (one unfinished record per Sonar issue): ${violation}`,
    });
  }
  return violations;
}

async function admitIssue(deps: ScoutDeps, issue: SonarIssue, key: string, baseSha: string, result: ScoutResult): Promise<void> {
  if ((await deps.store.load(key)) !== undefined) {
    result.known++;
    return;
  }
  const record = await admit(deps, issue, key, baseSha);
  (record.state === "REFUSED" ? result.refused : result.queued).push(record);
}

/**
 * Polls until SonarQube's latest analysis of the base branch is `sha`. False when `timeoutMs` passes first
 * (counted in polls, so a fake `sleep` needs no clock).
 */
export async function waitForAnalysis(wait: AnalysisWait, project: string, sha: string): Promise<boolean> {
  for (let waited = 0; ; waited += wait.pollMs) {
    if ((await wait.source.getLatestAnalysisRevision(project)) === sha) return true;
    if (waited + wait.pollMs > wait.timeoutMs) return false;
    await wait.sleep(wait.pollMs);
  }
}

function emptyResult(): ScoutResult {
  return { queued: [], refused: [], superseded: [], violations: [], known: 0, unresolved: 0, issues: [] };
}

/** Waits for the analysis of the base tip; returns the tip, or what to report when SonarQube is behind. */
async function awaitBase(deps: ScoutDeps): Promise<{ baseSha: string } | { deferred: ScoutResult }> {
  if (deps.analysis === undefined) return { baseSha: "" };
  const baseSha = await deps.git.baseSha();
  if (await waitForAnalysis(deps.analysis, deps.target.sonar_project, baseSha)) return { baseSha };
  await deps.ledger.append({
    ts: deps.now().toISOString(),
    agent: "scout",
    kind: "scan",
    detail: `scan deferred: SonarQube has not analysed ${baseSha} yet`,
  });
  return { deferred: { ...emptyResult(), deferredFor: baseSha } };
}

/**
 * Looks for new work: one QUEUED record per new key, REFUSED for `refuse_paths`, nothing for known keys.
 * An issue with a new key retires its older unfinished records, so one Sonar issue has one live record.
 */
export async function runScout(deps: ScoutDeps): Promise<ScoutResult> {
  const { target } = deps;
  const { types, max_severity: maxSeverity } = target.issue_filter;
  const base = await awaitBase(deps);
  if ("deferred" in base) return base.deferred;
  const issues = await deps.sonar.searchIssues(target.sonar_project, { types, maxSeverity });
  const result: ScoutResult = { ...emptyResult(), issues };
  const baseSha = base.baseSha === "" && issues.length > 0 ? await deps.git.baseSha() : base.baseSha;
  for (const issue of issues) {
    const key = await keyFor(deps, issue, baseSha);
    if (key === undefined) {
      result.unresolved++;
      continue;
    }
    await admitIssue(deps, issue, key, baseSha, result);
    result.superseded.push(...(await supersedeBy(deps, issue.key, key)));
  }
  result.superseded.push(...(await settleStragglers(deps)));
  result.violations = await checkInvariant(deps);
  await deps.ledger.append({
    ts: deps.now().toISOString(),
    agent: "scout",
    kind: "scan",
    detail:
      `${target.name}: ${issues.length} issues, ${result.queued.length} queued, ${result.refused.length} refused ` +
      `(${REFUSE_PATHS_REASON}), ${result.known} known, ${result.unresolved} without a file at base` +
      (result.superseded.length > 0 ? `, ${result.superseded.length} superseded` : ""),
  });
  return result;
}
