# P12g — "Tirion made no changes" may mean another PR already fixed it: ask SonarQube before refusing

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened (real Timber run, 2026-12-20, key `67c304cffc`)

`1b62d55f88` (S2871, `source-scraper/src/report.ts:116`) merged as PR #9. Its fix changed the `.sort()` calls on line 116 **and** line 117, because they are a pair. One second later the crew started `67c304cffc` (S2871, line 117). SonarQube had not analysed the new `main` yet, so `stillOpen` said the issue was open. Tirion looked at line 117, saw it already had a compare function, and rightly made no change. The record was refused with `Tirion made no changes`, and the Morning Report lists it as refused. SonarQube later confirmed there is no S2871 left in `report.ts`. The issue was fixed, not refused.

## Fix

1. When Tirion makes no changes on a record (today: refuse with `Tirion made no changes`), first wait until SonarQube's latest analysis of the base branch has the current `origin/<base_branch>` tip as its revision (reuse Scout's wait from P12c, with `pacing.sonar_poll_seconds` and `pacing.sonar_timeout_minutes`), then check the issue again.
   - If the issue is no longer open, retire the record as `resolved upstream` (the existing reason). The report already counts those apart from refusals.
   - If it is still open, refuse as today.
   - If the wait times out, refuse as today and add `(SonarQube had not analysed <sha> yet)` to the reason.
2. In the report, an issue that one record left as `Tirion made no changes` and that the ledger later shows fixed by a merged PR or resolved upstream must be counted as fixed or resolved, not refused (the per-Sonar-issue grouping from P12c).
3. Tests from the sequence above (fakes): a no-change record whose issue closes once the analysis catches up is retired as resolved upstream; one that stays open is refused; a timeout refuses with the note.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(workflow): ask SonarQube before refusing a no-change run (P12g)`. Do not push. In your answer, list the files changed and the new tests.
