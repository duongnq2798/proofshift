import { transition, type IssueRecord, type IssueState } from "./state.js";
import type { LedgerEvent } from "./store.js";

export const RESOLVED_UPSTREAM = "resolved upstream: no longer open in SonarQube";
export const SUPERSEDED_KIND = "superseded";
const COMMENT_SIGNATURE = "ProofShift";
/** States before the first push: no PR can exist yet. */
const NO_PR_YET: readonly IssueState[] = ["QUEUED", "WORKTREE_READY"];

export function supersededBy(newKey: string): string {
  return `superseded by ${newKey} (file changed since it was queued)`;
}

export function conflictsWithMain(sha: string): string {
  return `superseded: conflicts with main after ${sha.slice(0, 8)}`;
}

export function fileGoneAtTip(sha: string): string {
  return `superseded: the file no longer exists on main at ${sha.slice(0, 8)}`;
}

/** The comment a closed PR gets: the reason, then who closed it. */
export function closeComment(reason: string): string {
  return `${reason} — ${COMMENT_SIGNATURE}`;
}

export interface RetireDeps {
  store: { save(record: IssueRecord): Promise<void> };
  ledger: { append(event: LedgerEvent): Promise<void> };
  now: () => Date;
  /** Closes the open PR of the branch, if there is one. Never deletes the branch. */
  closePr(branch: string, comment: string): Promise<unknown>;
}

function mayHavePr(record: IssueRecord): boolean {
  return record.prNumber !== undefined || !NO_PR_YET.includes(record.state);
}

/**
 * Ends an unfinished record without a fix of its own: closes its open PR (the PR first, so a record
 * is never terminal while its PR is still open), then REFUSED with `reason`, a `transition` event and a
 * `superseded` event. Branches stay.
 */
export async function retireRecord(
  record: IssueRecord,
  reason: string,
  deps: RetireDeps,
  agent: string,
): Promise<IssueRecord> {
  const retired = transition(record, "REFUSED", reason, deps.now());
  if (mayHavePr(record)) await deps.closePr(record.branch, closeComment(reason));
  await deps.store.save(retired);
  const ts = deps.now().toISOString();
  await deps.ledger.append({ ts, agent, key: record.key, from: record.state, to: "REFUSED", kind: "transition", detail: reason });
  await deps.ledger.append({ ts, agent, key: record.key, kind: SUPERSEDED_KIND, detail: reason });
  return retired;
}
