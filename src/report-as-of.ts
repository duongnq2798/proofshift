import type { HistoryEntry, IssueRecord } from "./state.js";
import type { LedgerEvent } from "./store.js";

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
 * When each key's record came to exist (ms since the epoch): its earliest `queued` event, or its earliest event of
 * any kind when it has none. A record is created `QUEUED` with an empty history, so its first transition can be
 * days later. Keys with no event are absent; events whose time cannot be read are ignored.
 */
export function creationTimes(events: readonly LedgerEvent[]): Map<string, number> {
  const queued = new Map<string, number>();
  const any = new Map<string, number>();
  const earliest = (map: Map<string, number>, key: string, at: number): void => {
    const seen = map.get(key);
    if (seen === undefined || at < seen) map.set(key, at);
  };
  for (const event of events) {
    const at = Date.parse(event.ts);
    if (event.key === undefined || Number.isNaN(at)) continue;
    earliest(any, event.key, at);
    if (event.kind === "queued") earliest(queued, event.key, at);
  }
  return new Map([...any, ...queued]);
}

/** When the record was created: from the ledger, else its first history entry (undefined when neither can be read). */
function createdAt(record: IssueRecord, created: ReadonlyMap<string, number> | undefined): number | undefined {
  const fromLedger = created?.get(record.key);
  if (fromLedger !== undefined) return fromLedger;
  const first = record.history[0];
  const at = first === undefined ? Number.NaN : Date.parse(first.at);
  return Number.isNaN(at) ? undefined : at;
}

/**
 * The record as it stood at `cutoff` (ms since the epoch): its `history` replayed up to then, starting from
 * `QUEUED`. Undefined when the record was created after the cutoff (`created`, from `creationTimes`; without an
 * entry for its key, its first history entry), so it was not in that day's backlog. A record with nothing after the
 * cutoff is returned as it is. Only the fields the report reads are rewound: `state`, `history`, `prNumber`,
 * `headSha` and `refusedReason`.
 */
export function recordAsOf(
  record: IssueRecord,
  cutoff: number,
  created?: ReadonlyMap<string, number>,
): IssueRecord | undefined {
  const born = createdAt(record, created);
  if (born !== undefined && born > cutoff) return undefined;
  const kept = record.history.filter((entry) => happenedBy(entry, cutoff));
  if (kept.length === record.history.length) return record;
  const last = kept.at(-1);
  const then: IssueRecord = { ...record, state: last?.to ?? "QUEUED", history: kept };
  const refused = kept.findLast((entry) => entry.to === "REFUSED");
  if (last?.to === "REFUSED" && refused !== undefined) then.refusedReason = refused.note;
  else delete then.refusedReason;
  if (!hadPr(kept)) {
    delete then.prNumber;
    delete then.headSha;
  }
  return then;
}

/** The records that were in the backlog at `cutoff`, each as it stood then. */
export function recordsAsOf(
  records: readonly IssueRecord[],
  cutoff: number,
  created?: ReadonlyMap<string, number>,
): IssueRecord[] {
  return records.flatMap((record) => {
    const then = recordAsOf(record, cutoff, created);
    return then === undefined ? [] : [then];
  });
}
