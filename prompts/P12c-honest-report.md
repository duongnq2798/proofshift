# P12c — Make the Morning Report honest per Sonar issue, and stop Scout from reading a stale analysis

Follow `AGENTS.md`. Run `npm run report -- --date 2026-12-20` and read `runs/2026-12-20/morning-report.md` next to `runs/2026-12-20/ledger.jsonl`. This is the report of our first real day: 3 crew runs, 13 PRs merged, 4 closed. It is **wrong or misleading in the ways listed below**. WeMakeDevs judges this report on honesty ("a report that admits what went wrong beats one that only shows the wins"), so every item matters. Do not edit the ledger. Fix the report code and add tests built from the real patterns, using a trimmed copy of the real ledger as a fixture.

## Report fixes

1. **Group by Sonar issue, not by key.** Several keys can belong to one Sonar issue (P12b explains why). For each Sonar issue, report one final outcome: fixed (PR link), refused (reason), or still open. Examples from the real ledger:
   - `71c92f021a` (git.ts S2871) is listed as "retries exhausted". Its Sonar issue was fixed later by PR #2 under key `58c22dfedd`. Say "attempt refused by a pipeline bug; the issue was fixed later in #2".
   - S4036 in `src/verify.ts` appears twice in "refused". It is one issue.
   - The headline must count Sonar issues: fixed, refused, still open.
2. **"What shipped" flags duplicates.** PR #4 merged a change that #3 had already made, and the merge was a no-op. Show it as `duplicate of #3 (no-op)`. Do not count it as a fix. Do the same for any merged PR whose Sonar issue already had a merged PR.
3. **"Needs you" shows only what is really still open.** An `error` event whose record later ended as MERGED or REFUSED (superseded or resolved upstream) is history, not a pending item, so it moves to "What broke". "Needs you" must contain the S4036 refusal ("needs a human decision: PATH handling in verify.ts"), plus any open PR not created by the crew run that is still open.
4. **Unknown cost.** Before P12a, Tirion runs logged `usdMicros=0` because the result file was missing. A real Tirion run never costs exactly 0. In the receipt, show any `tirion` event with `usdMicros=0` (or `unknown`) as **unknown cost**: "Tirion: $1.01 known + N runs of unknown cost (before the P12a fix)". In the shipped table, PR #1's cost is "unknown", not "$0.00".
5. **Triage tokens.** When `mode` is `rules`, no model ran. Count tokens and cost as 0 even if the event says `tokens=7551`; those numbers came from the stand-in provider before P12a. Report "Omega triage: N calls, rule-based, $0, no model tokens".
6. **Only targets that ran.** Show "Before → after" only for targets that have `measures_start` that day. Drop the all-unknown `timber` table.
7. **Operator notes.** Add `npm run crew -- note --about <ISO time> "<text>"`. It appends a ledger event `{ kind: "operator_note", about, detail }` stamped with the **real current time**. The report shows each note in "What broke" at its `about` time, labelled `operator note, written <ts>`. This is how we record why a run was stopped without rewriting history.
8. **Runs and stops.** In the receipt, list each crew run (start, end, how it ended: signal / backlog-empty / budget) and the total.

## Scout fix: don't read a stale analysis

In run 3, PR #16 merged at 12:30:26. Scout scanned 2 seconds later, before SonarQube had analysed the new `main`. It queued `3168fb737d` (already fixed), ran Tirion on it ($0.05), and only the pre-merge check retired it. Before each scan, wait until SonarQube's latest analysis of the base branch (`api/project_analyses/search?project=<key>&ps=1` → `revision`) equals the tip of `origin/<base_branch>`. Poll with `pacing.sonar_poll_seconds`, up to `pacing.sonar_timeout_minutes`. If it times out, skip the scan this round and log `scan deferred: SonarQube has not analysed <sha> yet`. Test it with a fake.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Then regenerate `runs/2026-12-20/morning-report.md` and `.html` with `npm run report -- --date 2026-12-20`, and paste the new headline, "Needs you" and receipt sections into your answer. Commit only the code and tests, with `fix(report): one outcome per Sonar issue, honest costs, operator notes; scout waits for analysis (P12c)`. Do **not** commit `runs/`. Do not push.

