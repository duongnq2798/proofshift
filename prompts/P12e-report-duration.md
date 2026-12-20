# P12e — The headline must say how long the crew worked, not the span from first to last event

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

Run `npm run report -- --date 2026-12-20` and read the headline of `runs/2026-12-20/morning-report.md`. It says `Night shift 4h13m`. That day had 4 separate crew runs (3 on our own repo in the morning, 1 on Timber in the afternoon) with idle hours between them. `4h13m` is the time from the first event to the last one, and a reader takes it as 4 hours of continuous work. That is misleading, and judges score this report on honesty.

## Fix

1. In the headline, report the crew's working time as the **sum of the crew runs' durations** (from each run's start to its stop event; the receipt already lists the runs since P12c). When there is more than one run, say so: `4 crew runs, 1h20m of work` (real numbers from the ledger). When there is one run, keep the current form, `Night shift 6h41m`.
2. Operator notes and other events outside any run (for example a `note` written after a run) must not stretch any run's duration.
3. In the receipt, keep the per-run list and add the total working time and the first-to-last span, each labelled for what it is.
4. Tests from the real pattern: a day with several runs and idle gaps between them; a note written hours after the last run; a single-run night.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Regenerate the report with `npm run report -- --date 2026-12-20` and paste the new headline and the receipt section into your answer. Commit only code and tests, with `fix(report): headline counts working time across runs, not the first-to-last span (P12e)`. Do not commit `runs/`. Do not push.
