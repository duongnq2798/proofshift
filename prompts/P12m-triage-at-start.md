# P12m — Triage what the start-up scout found before picking work

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened (crew run on Timber, 2026-12-21 05:31, `--triage model --max-issues 2`)

Before the run, the operator used `crew requeue b38cc46019 079306f9a3 --retriage`. Both records were `QUEUED` with no saved triage decision. The crew then merged two other issues (`41bfb643c5`, PR #14, and `d44a69bf67`, PR #15) whose `fixer` decisions had been saved on an earlier night. It never asked Triage about the two requeued issues: the ledger has no `triage` event at all.

The cause is in `Crew.run()`. It calls `scoutAll()` at start-up, not `refreshBacklog()`, so `lastScout` is set but `triageQueued()` does not run. In `loop()`, `pickNext()` then sees that a scout is not due, and `plan()` is not empty because older `fixer` decisions are still waiting. So nothing is triaged until `SCOUT_INTERVAL_MS` (30 minutes) has passed or the plan runs dry. Any issue the start-up scout queues, or any issue requeued with `--retriage`, waits behind the whole older backlog, whatever its priority. In a short run it is never triaged.

## Fix

1. In `run()`, keep the order: scout, then the unfinished records, then the loop. After `unfinishedFirst()` and before `loop()`, run `triageQueued()` once, unless a stop reason already applies (signal, infrastructure, deadline). Triage is still skipped when the budget is exhausted, as it is now.
2. `dryRun()` already uses `refreshBacklog()`; leave it as it is.
3. Do not change the 30-minute rescout, the planner order or how saved decisions are reused.
4. Tests:
   - a QUEUED record with no saved decision is triaged before the first issue runs, even when older `fixer` records are already planned;
   - with the higher priority it then runs first;
   - a record with a saved decision is not triaged again;
   - an unfinished record still runs before triage;
   - nothing is triaged when the crew starts with the budget already exhausted.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(crew): triage what the start-up scout queued before picking work (P12m)`. Do not push.
