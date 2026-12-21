# P12v: Morning Report: wall-clock Sonar wait, and the base branch quality gate

## What happened

The operator checked the 2026-12-21 Morning Report (`npm run report -- --date 2026-12-21`) by hand. Two things in it are wrong or missing.

1. **A negative percentage in the Receipt.**
   - The rows read: "Waiting on SonarQube | 5h26m", "Working time (crew runs, idle excluded) | 4h19m", and "Working vs waiting (time we were up) | -26% working, 126% waiting".
   - Cause: `sonarWaitMs` in `src/report-ledger.ts` adds up each issue's own `SONAR_PENDING` interval. When several PRs wait at the same time, the same minutes are counted once per PR, so the sum can be larger than the time the crew was up. `timeSplit` in `src/report-document.ts` then divides by `workMs` and goes below zero.
2. **The base branch quality gate is not in the report.**
   - Every PR passed its own Sonar PR gate, but the Express target's `main` gate turned red at 03:33:59Z on 2026-12-21, after PR #22 merged. The failing condition is `new_duplicated_lines_density` = 12.0 (3 duplicated lines out of 25 new lines).
   - Why the PR gates did not catch it: SonarCloud ignores duplication conditions while new code is under 20 lines. Each PR changed 1–2 lines. On `main`, the new code reached 21 lines when #22 merged.
   - The 3 lines are the `localeCompare` comparators added by the S2871 PRs in `test/app.router.js`. They sit inside test blocks that upstream Express had already duplicated (2014–2024), so they count as new duplicated lines.
   - The report says nothing about this. A morning reader would not know the base branch gate is red.

## What to build

1. **Wall-clock Sonar wait.**
   - Change `sonarWaitMs` so that it returns the length of the **union** of all `SONAR_PENDING` intervals, after removing crash downtime as it does now. That is the wall-clock time during which at least one PR was waiting.
   - Keep the summed per-PR value too, as a separate export (for example `sonarWaitSumMs`).
   - In the Receipt:
     - Show "Waiting on SonarQube (wall clock: at least one PR waiting)" with the union.
     - Add a row "Waiting on SonarQube, summed over PRs" with the sum, so nothing is hidden.
   - `timeSplit` must never print a value below 0% or above 100%. Clamp the waiting share to `[0, workMs]`.
   - **Union across runs:** only count wait time inside the crew runs' windows. A PR still pending when a run ended stops counting at that run's end and starts again at the next run's start, if it is still pending then. Use the run windows the report already computes for "Working time". If that is hard, explain the choice in a code comment and keep the union no larger than `workMs`.
2. **Base branch quality gate, Before → after.**
   - For every target in "Before → after", add a row "Quality gate (base branch)" with a Before and an After value (`OK`, `ERROR` or unknown).
   - Read both values from history so the report stays the same when it is generated again on a later day (P12p).
     - Call `/api/measures/search_history?component=<sonar_project>&metrics=alert_status&branch=<base_branch>&ps=1000`, following pages if needed.
     - **Before** is the last value whose date is at or before that target's `measures_start` time.
     - **After** is the last value at or before its `measures_end` time.
     - If there is no such value, or the call fails, show unknown and add a warning, as the other Sonar reads do.
   - If **After** is `ERROR`, add an item to **Needs you**.
     - The text says that the target's base branch quality gate is red, and since which analysis: the first `ERROR` analysis date after the last `OK` within that day, in the report's local time.
     - Link to `https://sonarcloud.io/summary/new_code?id=<sonar_project>&branch=<base_branch>`.
     - If `/api/qualitygates/project_status?projectKey=<p>&branch=<b>` (live, current) still reports `ERROR`, list its failing conditions as `metric actual (threshold op error)`, labeled "now". If it no longer does, say it is green now.
     - This item must count toward the 3-item cap like the others, and come before the per-issue "needs a human decision" items.
   - Put the new Sonar calls in the existing Sonar client (`src/sonar.ts`), with the same retry and error-cause handling (P12t, P12u). Read them in `collectSonarFacts` (`src/report-sonar.ts`).
3. **Log the gate in the crew too, for future nights.** In `logMeasures` (`src/crew.ts`), add `quality_gate=<OK|ERROR|...>` for the base branch to the `measures_start` / `measures_end` line. A failure to read it is logged and is never fatal, like the measures. The report may prefer this value when the ledger has it, and fall back to history when it does not.

## Tests

- **`sonarWaitMs`:**
  - Two PRs pending at overlapping times give the union, not the sum.
  - Disjoint intervals give the sum.
  - Crash downtime is removed.
  - The union never exceeds the summed run windows.
- **`timeSplit`:** never below 0% or above 100%, including when the wait is greater than `workMs`.
- **Base gate rows:** with a fake Sonar client, Before and After come from history at the right timestamps. An `ERROR` After adds the Needs-you item with the live failing conditions. A failed call gives unknown and a warning.
- **`logMeasures`:** includes `quality_gate=`.
- Keep the whole suite green, and run `npm run lint`, `npm run typecheck` and `npm test`.

## Rules

- Do not change `proofshift.yml`, any quality gate, or any target repo. Do not edit `runs/`.
- Do not regenerate the report yourself; the operator does that after the commit.
- Add one row to the README's "What went wrong" table:
  - **What went wrong:** the 2026-12-21 Morning Report showed "-26% working, 126% waiting", because Sonar wait was summed over PRs that waited at the same time, and it did not show that Express's base branch gate had turned red.
  - **Cause of the red gate:** new-code duplication; SonarCloud skips duplication conditions under 20 new lines, so every PR gate passed while `main` crossed 20 lines.
  - **Fix:** the wait is now the wall-clock union, with the sum shown beside it; the report shows each target's base branch gate before and after and flags a red one under Needs you.
- Commit message: `fix(report): wall-clock Sonar wait; base branch quality gate before/after and in Needs you`.
