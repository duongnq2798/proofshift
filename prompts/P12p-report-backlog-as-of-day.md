# P12p — A past day's report must not change when it is generated again

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What is wrong

`npm run report -- --date 2026-12-20` regenerated on 2026-12-21 says "20 refused · 33 still open". When it was generated on 2026-12-20 it said "17 refused · 39 still open". The ledger for 2026-12-20 has not changed since then (`git log -- runs/2026-12-20/ledger.jsonl`). The backlog counts and lists (refused, still open, resolved upstream, "Needs you", "What we refused to touch") are read from the current checkpoint store. So they include what happened on later days, for example a `needs_human` decision made on 2026-12-21. A report for a past date must describe the backlog as it was at the end of that date.

## Fix

1. For a report date D, compute each record's state at the end of D: replay its `history` transitions with `at` up to the end of D (the same local-date rule as the ledger folder), starting from its first state. A record whose first history entry, or whose creation, is after D is not in that day's backlog.
2. Every backlog number and list in the report uses that state, so a past day's report is stable when it is generated again later. For today's date the result is the same as now.
3. Data that comes from outside (Sonar `closeDate`, the analyses and PR diffs used by P12n) stays as it is. "Resolved upstream" is judged at the end of D when the data allows it, and otherwise as now. Say which one you did in a code comment.
4. Tests:
   - a record refused on day 2 counts as still open (or queued) in day 1's report;
   - a record requeued on day 2 still counts as refused in day 1's report;
   - a record first queued on day 2 is not in day 1's backlog;
   - today's report is unchanged.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(report): backlog as of the end of the report's day (P12p)`. Do not push.
