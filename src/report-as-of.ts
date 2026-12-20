import type { HistoryEntry, IssueRecord } from "./state.js";

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/**
 * The last millisecond of the report's date: local midnight of the next day at the report's offset (minutes
 * east of UTC), less one. The same local-date rule as the ledger folder's name.
 */
export function endOfDay(date: string, offsetMinutes: number): number {
  return Date.parse(`${date}T00:00:00Z`) + MS_PER_DAY - offsetMinutes * MS_PER_MINUTE - 1;
}

/** An entry whose time cannot be read is kept: it cannot be shown to be later. */
function happenedBy(entry: HistoryEntry, cutoff: number): boolean {
  const at = Date.parse(entry.at);
  return Number.isNaN(at) || at <= cutoff;
}

/** The PR belongs to the record only once it opened one; a requeue forgets it. */
function hadPr(history: readonly HistoryEntry[]): boolean {
  const requeued = history.findLastIndex((entry) => entry.from === "REFUSED" && entry.to === "QUEUED");
  return history.slice(requeued + 1).some((entry) => entry.to === "PR_OPEN");
}

/**
 * The record as it stood at `cutoff` (ms since the epoch): its `history` replayed up to then, starting from its
 * first state. Undefined when its first history entry is later, so the record was not in that day's backlog.
 * A record with no history, or none after the cutoff, is returned as it is. Only the fields the report reads are
 * rewound: `state`, `history`, `prNumber`, `headSha` and `refusedReason`.
 */
export function recordAsOf(record: IssueRecord, cutoff: number): IssueRecord | undefined {
  const kept = record.history.filter((entry) => happenedBy(entry, cutoff));
  if (kept.length === record.history.length) return record;
  const last = kept.at(-1);
  if (last === undefined) return undefined;
  const then: IssueRecord = { ...record, state: last.to, history: kept };
  const refused = kept.findLast((entry) => entry.to === "REFUSED");
  if (last.to === "REFUSED" && refused !== undefined) then.refusedReason = refused.note;
  else delete then.refusedReason;
  if (!hadPr(kept)) {
    delete then.prNumber;
    delete then.headSha;
  }
  return then;
}

/** The records that were in the backlog at `cutoff`, each as it stood then. */
export function recordsAsOf(records: readonly IssueRecord[], cutoff: number): IssueRecord[] {
  return records.flatMap((record) => {
    const then = recordAsOf(record, cutoff);
    return then === undefined ? [] : [then];
  });
}
