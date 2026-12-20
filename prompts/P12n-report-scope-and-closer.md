# P12n — The Morning Report: only that day's merges, and the merge that really closed the Sonar issue

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What is wrong (report for 2026-12-21, `npm run report -- --date 2026-12-21`)

1. **Scope.** On 2026-12-21 the crew merged 4 PRs on Timber (#14–#17). The report's "What shipped" table also lists #2–#13, which were merged on 2026-12-20 and have only "unknown" in every column. Because of that, the headline says "15 Sonar issues fixed (16 PRs merged, 1 of them duplicate no-ops)". A daily report must count and list only the merges whose `MERGED` transition is in that date's ledger. Backlog numbers (refused, still open, resolved upstream) stay as they are: they describe the state at the end of the shift.

2. **"Duplicate no-op" is wrong, and the wrong PR gets it.** Several Sonar issues were merged twice under two keys. The operator checked each case against SonarQube's `closeDate` and the analysis of each merge commit:

   | Sonar issue | Merges | What really happened |
   | --- | --- | --- |
   | `AaKNsjZ_Pz3OZibHMZB2` (Project A, `src/plug-probe.ts`) | #3 (`1fa531d8`), then #4 (`77d6401e`, +2 −2) | Closed by the analysis of #3 (04:45:50Z). #4 came after it was already closed. |
   | `AaKNsjZ5Pz3OZibHMZBx` (Project A, `src/report-format.ts`) | #8 (`3e7184f8`), then #9 (`23f7c677`, +7 −1) | Closed by the analysis of #8 (04:58:18Z). #9 came after. |
   | `AaKNU-enJ7EgO8WESueu` (Timber, `src/lib/facts.ts:13`) | #5 (`ebb579a8`, +1 −1, 2026-12-20), then #17 (`b28d7433`, +37 −5, 2026-12-21) | Still open after #5. Closed by the analysis of #17 (2026-12-20T22:52:31Z). |

   None of these PRs has an empty diff, so none is a "no-op". On 2026-12-21 the report calls #5 "duplicate of #17 (no-op)". The truth is the other way round: #5 changed the code but did not close the issue, and #17 closed it.

## Fix

1. **Daily scope.** "What shipped", the merged and fixed counts in the headline, and the duplicate count use only records whose `→ MERGED` transition falls in the report's date (the same local-date rule the ledger file uses). Earlier merges are not listed. If any exist, add one line under the table: `N PRs merged on earlier days are in those days' reports.`

2. **Which merge closed the issue.** For every Sonar issue in the report that has one or more merged records, find the merge that closed it:
   - ask SonarQube for the issue (`api/issues/search?issues=<key>`) and read its `status`, `resolution` and `closeDate`;
   - map each merge commit to its analysis date (`api/project_analyses/search`, matching `revision`).

   Then classify each merge:
   - `fixed`: the issue is `CLOSED/FIXED` and this merge's analysis is the first one at or before the `closeDate`, matching it;
   - `did not close the Sonar issue (closed later by #N)` or `(still open)`: merged before the closing merge, or while the issue is still open;
   - `redundant: the issue was already closed by #N`: merged after the issue was closed;
   - `no-op`: only when the merge changed no file (empty diff), whatever else applies.

   If Sonar or the analysis list cannot be read, say `unknown` and do not guess. "Fixed" counts become distinct Sonar issues whose closing merge is in the report.

3. The headline wording follows these classes: for example, `4 PRs merged · 4 Sonar issues closed`, plus `· 1 merge did not close its issue` or `· 1 redundant merge` only when such merges exist in the scope. Drop the phrase "duplicate no-ops".

4. Keep everything else in the report as it is (the receipt, refusals, "Needs you", timings, costs).

5. Tests, with fake Sonar and fake ledgers:
   - a report for day 2 does not list day-1 merges and prints the "earlier days" line;
   - the Timber case: the first merge leaves the issue open and the second closes it, so the first is "did not close… (closed later by #17)" and the second is "fixed";
   - the Project A case: the first merge closes the issue and the second is "redundant… #3";
   - an empty-diff merge is "no-op";
   - Sonar unavailable gives `unknown`.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(report): daily scope, and classify each merge by the analysis that closed its Sonar issue (P12n)`. Do not push.
