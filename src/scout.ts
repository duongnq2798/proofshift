import { isRefusedPath, type TargetConfig } from "./config.js";
import { branchFor, issueKey } from "./git.js";
import type { RecordStore } from "./memory-store.js";
import type { IssueQuery, SonarIssue } from "./sonar.js";
import { transition, type IssueRecord } from "./state.js";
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

export interface ScoutDeps {
  target: TargetConfig;
  sonar: ScoutSonar;
  git: ScoutGit;
  store: Pick<RecordStore, "load" | "save">;
  ledger: { append(event: LedgerEvent): Promise<void> };
  now: () => Date;
}

export interface ScoutResult {
  /** Records created as QUEUED. */
  queued: IssueRecord[];
  /** Records created as REFUSED because the path is in `refuse_paths`. */
  refused: IssueRecord[];
  /** Issues whose key already has a record: left exactly as they are. */
  known: number;
  /** Issues whose file could not be read at the base commit, so no key exists. */
  unresolved: number;
  /** Everything Sonar returned (the crew keeps it for the prompts). */
  issues: SonarIssue[];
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

/** Looks for new work: one QUEUED record per new key, REFUSED for `refuse_paths`, nothing for known keys. */
export async function runScout(deps: ScoutDeps): Promise<ScoutResult> {
  const { target } = deps;
  const { types, max_severity: maxSeverity } = target.issue_filter;
  const issues = await deps.sonar.searchIssues(target.sonar_project, { types, maxSeverity });
  const result: ScoutResult = { queued: [], refused: [], known: 0, unresolved: 0, issues };
  const baseSha = issues.length === 0 ? "" : await deps.git.baseSha();
  for (const issue of issues) {
    const key = await keyFor(deps, issue, baseSha);
    if (key === undefined) {
      result.unresolved++;
    } else if ((await deps.store.load(key)) !== undefined) {
      result.known++;
    } else {
      const record = await admit(deps, issue, key, baseSha);
      (record.state === "REFUSED" ? result.refused : result.queued).push(record);
    }
  }
  await deps.ledger.append({
    ts: deps.now().toISOString(),
    agent: "scout",
    kind: "scan",
    detail:
      `${target.name}: ${issues.length} issues, ${result.queued.length} queued, ${result.refused.length} refused ` +
      `(${REFUSE_PATHS_REASON}), ${result.known} known, ${result.unresolved} without a file at base`,
  });
  return result;
}
