# P12q — A record exists from the time Scout queued it, not from its first transition

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What is wrong (after P12p)

P12p drops a record from day D's backlog when its first `history` entry is after D. But a record is created `QUEUED` with an empty history: the first entry is its first transition, often days later.

Example: `46fa62741b` (`S4036`, `orchestrator/src/executors.ts:459`, Sonar issue `AaKNU-dsJ7EgO8WESuel`).
- Scout queued it at `2026-12-20T09:56:33.789Z`: there is a `kind: "queued"` event in `runs/2026-12-20/ledger.jsonl`.
- Its first history entry is the model's `needs_human` decision at `2026-12-20T22:43:00Z`, which is 2026-12-21 local time.

P12p drops it from the 2026-12-20 report. That Sonar issue then falls back to its older record `305e896ca4`, which is `REFUSED`, so the day-20 report now counts it as refused. At the end of 2026-12-20 the issue had a live `QUEUED` record, and the report generated on 2026-12-20 rightly counted it as still open. `3298a1fc64` and `df11e446d9` were also queued on 2026-12-20 and first transitioned on 2026-12-21, and they are dropped the same way. The day-20 headline went from "17 refused · 39 still open · 1 resolved upstream" to "18 refused · 34 still open · 2 resolved upstream", which is wrong.

## Fix

1. A record's creation time is the earliest ledger event for its key with `kind: "queued"`, read from every `runs/*/ledger.jsonl` (use the earliest event of any kind if there is no `queued` event). Only if the key has no event in any ledger, fall back to the first history entry, as now.
2. A record exists at the cutoff when its creation time is at or before the cutoff. Its state at the cutoff is the replay from P12p; with no transition before the cutoff it is `QUEUED`.
3. Tests:
   - a record queued on day 1 (ledger event) whose first transition is on day 2 is `QUEUED` in day 1's backlog;
   - a record queued on day 2 is not in day 1's backlog;
   - with no ledger event, the history fallback still applies.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(report): a record exists from its queued event, not its first transition (P12q)`. Do not push.
