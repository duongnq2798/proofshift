# P13d — README: the 2026-12-20 headline must be the report's, word for word

Follow `AGENTS.md`. Edit only `README.md`.

## What is wrong

Under `### 2026-12-20`, the README says "Headline, copied from the report:", but the quote below it is a mix of an old version of the report and the new wording:

> 7 crew runs, 1h17m of work · 25 PRs merged · 22 Sonar issues closed · … · 19 refused · 43 still open · no crashes · $2.05 + unknown

The paragraph after it also describes the old seven-run version (1h17m, 4h55m, $2.05, 40 Tirion runs, "no crashes"). It does not match `runs/2026-12-20/morning-report.md`.

## Facts (operator-checked, from the current report and ledger)

- The report headline now reads exactly:
  **13 crew runs, 1h33m of work · 25 PRs merged · 22 Sonar issues closed · 1 merge did not close its issue · 2 redundant merges · 17 refused · 39 still open · 1 resolved upstream · 3 crashes at 16:37, 16:47 and 16:58, resumed cleanly · $2.29 + unknown**
- The version generated on 2026-12-20 (commit `3ee7d09`) read "23 Sonar issues fixed (25 PRs merged, 2 of them duplicate no-ops) · 17 refused · 39 still open · 1 resolved upstream", with the rest the same.
- The 13 runs:
  - runs 1–7 are the crew runs on both targets;
  - runs 8–13 are the three real plug-tests. Runs 8, 10 and 12 were killed on purpose with SIGKILL (the "3 crashes"), and runs 9, 11 and 13 are the restarts.
  - Run 13 ended with a signal from the plug-test's own shutdown.
  - Runs 1 and 2 were stopped by hand with SIGINT because of P12a and P12b.
- Times: the working time is 1h33m, the sum of the runs. The first to the last event spans 5h41m. The time down after the crashes adds up to 13 s.
- Cost: 45 Tirion runs. Tirion cost $2.29 for the runs whose cost is known, plus 4 runs of unknown cost (before P12a). Triage was rule-based: 81 calls, $0.
- Ledger: `runs/2026-12-20/ledger.jsonl` has 1681 lines. `runs/2026-12-21/ledger.jsonl` has 370.
- Two new report fixes made the day-20 report stable:
  - **P12p** (`007c28e`): the refused, still-open and resolved-upstream numbers were read from the current checkpoint store, so they changed when the report was generated again on a later day (20 refused, 33 still open). Now they describe the backlog at the end of the report's day.
  - **P12q** (`ec64bcf`): P12p first dated a record by its first transition instead of the `queued` ledger event, which dropped records queued on 2026-12-20 that first moved on 2026-12-21. Now the day-20 backlog numbers (17, 39, 1) are the same as in the version generated on 2026-12-20.

## Changes

1. Replace the quoted day-20 headline with the exact one above. Rewrite the paragraph after it with the facts above, and keep the sentence about the first version's wording.
2. Fix the ledger line count (1681).
3. Add P12p and P12q rows to the "What went wrong" table, linked to `prompts/`, and update the count in its intro.
4. Change nothing else.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only `README.md`, with `docs(readme): the 2026-12-20 headline as the report has it; P12p, P12q (P13d)`. Do not push.
