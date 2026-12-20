# Night-shift handover · 2026-12-20

**13 crew runs, 1h33m of work · 25 PRs merged · 22 Sonar issues closed · 1 merge did not close its issue · 2 redundant merges · 20 refused · 33 still open · 1 resolved upstream · 3 crashes at 16:37, 16:47 and 16:58, resumed cleanly · $2.29 + unknown**

## Needs you

- [S4036 in src/verify.ts: needs a human decision: PATH handling in verify.ts](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ7Pz3OZibHMZBy&open=AaKNsjZ7Pz3OZibHMZBy)
- [S2871 in model-builder/src/check.ts: needs a human decision: rules: next to a refused path (model-builder/src/check.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ciJ7EgO8WESueG&open=AaKNU-ciJ7EgO8WESueG)
- [S2871 in model-builder/src/hypergraph.ts: needs a human decision: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bGJ7EgO8WESueD&open=AaKNU-bGJ7EgO8WESueD)

8 more items below; we kept this list to 3.

## What shipped

We merged 25 PRs: 22 closed a Sonar issue, 1 did not close the Sonar issue, 2 redundant.

| PR | Rule | File | Δ cognitive complexity | Sonar PR gate | Behavior gate | Tirion attempts | Cost | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [#1](https://github.com/duongnq2798/proofshift/pull/1) | S2871 | src/plug-probe.ts | 3 → 3 (0) | passed | pass | 2 | unknown | fixed |
| [#2](https://github.com/duongnq2798/proofshift/pull/2) | S2871 | src/git.ts | 40 → 40 (0) | passed | pass | 1 | $0.03 | fixed |
| [#3](https://github.com/duongnq2798/proofshift/pull/3) | S2871 | src/plug-probe.ts | 3 → 3 (0) | passed | pass | 1 | $0.03 | fixed |
| [#4](https://github.com/duongnq2798/proofshift/pull/4) | S2871 | src/plug-probe.ts | 3 → 0 (-3) | passed (after 1 failed) | pass | 2 | $0.08 | redundant: the issue was already closed by #3 |
| [#5](https://github.com/duongnq2798/proofshift/pull/5) | S2871 | src/store.ts | 20 → 22 (+2) | passed | pass | 1 | $0.04 | fixed |
| [#6](https://github.com/duongnq2798/proofshift/pull/6) | S2871 | src/verify.ts | 42 → 42 (0) | passed | pass | 1 | $0.05 | fixed |
| [#7](https://github.com/duongnq2798/proofshift/pull/7) | S8786 | src/ledger-format.ts | 5 → 10 (+5) | passed | pass | 2 | $0.21 | fixed |
| [#8](https://github.com/duongnq2798/proofshift/pull/8) | S8786 | src/report-format.ts | 11 → 11 (0) | passed | pass | 1 | $0.05 | fixed |
| [#9](https://github.com/duongnq2798/proofshift/pull/9) | S8786 | src/report-format.ts | 13 → 0 (-13) | passed | pass | 1 | $0.03 | redundant: the issue was already closed by #8 |
| [#10](https://github.com/duongnq2798/proofshift/pull/10) | S8786 | src/sonar.ts | 22 → 24 (+2) | passed | pass | 1 | $0.03 | fixed |
| [#12](https://github.com/duongnq2798/proofshift/pull/12) | S8786 | src/tirion.ts | 25 → 30 (+5) | passed | pass | 1 | $0.05 | fixed |
| [#15](https://github.com/duongnq2798/proofshift/pull/15) | S8786 | src/tirion.ts | 30 → 30 (0) | passed | pass | 1 | $0.04 | fixed |
| [#16](https://github.com/duongnq2798/proofshift/pull/16) | S2310 | src/git.ts | 44 → 44 (0) | passed | pass | 1 | $0.03 | fixed |
| [#2](https://github.com/duongnq2798/timber-nightshift-target/pull/2) | S2871 | orchestrator/src/escalation.ts | 26 → 28 (+2) | passed | pass, no-regression 9 → 9 defects | 1 | $0.06 | fixed |
| [#3](https://github.com/duongnq2798/timber-nightshift-target/pull/3) | S2871 | orchestrator/src/vlm-views.ts | 65 → 70 (+5) | passed | pass, no-regression 9 → 9 defects | 1 | $0.03 | fixed |
| [#4](https://github.com/duongnq2798/timber-nightshift-target/pull/4) | S2871 | orchestrator/src/vlm-views.ts | 70 → 75 (+5) | passed (after 1 failed) | pass, no-regression 9 → 9 defects | 2 | $0.10 | fixed |
| [#5](https://github.com/duongnq2798/timber-nightshift-target/pull/5) | S8786 | src/lib/facts.ts | 6 → 6 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | did not close the Sonar issue (closed later by #17) |
| [#6](https://github.com/duongnq2798/timber-nightshift-target/pull/6) | S8786 | src/lib/i18n/build.ts | 6 → 12 (+6) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#7](https://github.com/duongnq2798/timber-nightshift-target/pull/7) | S8786 | orchestrator/src/detail/audit.ts | 94 → 94 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#8](https://github.com/duongnq2798/timber-nightshift-target/pull/8) | S2871 | source-scraper/src/report.ts | 51 → 56 (+5) | passed | pass, no-regression 9 → 9 defects | 3 | $0.25 | fixed |
| [#9](https://github.com/duongnq2798/timber-nightshift-target/pull/9) | S2871 | source-scraper/src/report.ts | 56 → 56 (0) | passed | pass, no-regression 9 → 9 defects | 3 | $0.22 | fixed |
| [#10](https://github.com/duongnq2798/timber-nightshift-target/pull/10) | S8786 | orchestrator/src/detail/research-loop.ts | 41 → 47 (+6) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#11](https://github.com/duongnq2798/timber-nightshift-target/pull/11) | S8786 | orchestrator/src/executors.ts | 44 → 44 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#12](https://github.com/duongnq2798/timber-nightshift-target/pull/12) | S8786 | orchestrator/src/research/fetch-proof.ts | 9 → 16 (+7) | passed | pass, no-regression 9 → 9 defects | 1 | $0.07 | fixed |
| [#13](https://github.com/duongnq2798/timber-nightshift-target/pull/13) | S8786 | orchestrator/src/research/judge.ts | 31 → 31 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |

4 PRs merged on later days are in those days' reports.

Δ is the file's cognitive complexity in the PR analysis minus its value on the base branch. Unknown means Sonar gave us no number.

## Before → after

### proofshift

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 10334 | 12554 | +2220 |
| bugs | 5 | 0 | -5 |
| vulnerabilities | 1 | 1 | 0 |
| code_smells | 6 | 0 | -6 |
| cognitive_complexity | 878 | 1039 | +161 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | A | better |
| security_rating | B | B | unchanged |

### timber

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 68924 | 68957 | +33 |
| bugs | 13 | 7 | -6 |
| vulnerabilities | 17 | 17 | 0 |
| code_smells | 39 | 33 | -6 |
| cognitive_complexity | 6365 | 6401 | +36 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | D | unchanged |
| security_rating | D | D | unchanged |

After is Sonar's latest analysis of the base branch when the shift ended. Merges Sonar had not analysed yet are not in it.

## What broke, and what we did about it

- **11:29** [S2871 in src/git.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). Attempt refused by a pipeline bug (Tirion's result file was missing, before the P12a fix); the issue was fixed later in #2.](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ3Pz3OZibHMZBu&open=AaKNsjZ3Pz3OZibHMZBu)
- **11:30** [S2871 in src/plug-probe.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/proofshift/pull/1)
- **11:31** operator note, written 2026-12-20T12:47:32+07:00: Stopped run 1 by hand (SIGINT). Every Tirion run ended attempt_failed: the result-file folder did not exist, so we read no result, and Tirion's sandbox cannot run our git tests. A correct one-line diff was thrown away. Fixed in P12a (c7e8a62).
- **11:42** operator note, written 2026-12-20T12:47:35+07:00: The requeue of 71c92f021a did not take effect (no requeued event in the ledger). The same Sonar issue was fixed anyway in PR #2 under a new key.
- **11:47** [S2871 in src/plug-probe.ts: Sonar gate failed on PR #4 (new_reliability_rating). Merged; redundant: the issue was already closed by #3.](https://github.com/duongnq2798/proofshift/pull/4)
- **11:54** [S8786 in src/ledger-format.ts: Attempt failed before the PR (behavior gate failed: npm test). We fixed it and merged.](https://github.com/duongnq2798/proofshift/pull/7)
- **12:03** Error from crew on 83598897e4: workflow failed in GATE_PASSED; the next run resumes it. S8786 in src/tirion.ts later ended refused (resolved upstream: no longer open in SonarQube).
- **12:06** [S8786 in src/tirion.ts: Sonar gate failed on PR #13 (new_maintainability_rating). This record was refused; the issue was fixed in #15.](https://github.com/duongnq2798/proofshift/pull/13)
- **12:08** Error from crew on d54bedba6f: workflow failed in GATE_PASSED; the next run resumes it. S8786 in src/tirion.ts later ended refused (superseded by 90788e32d9 (file changed since it was queued)).
- **12:10** [S8786 in src/tirion.ts: Sonar gate failed on PR #14 (new_maintainability_rating). This record was refused; the issue was fixed in #15.](https://github.com/duongnq2798/proofshift/pull/14)
- **12:12** operator note, written 2026-12-20T12:47:37+07:00: Stopped run 2 by hand (SIGINT). One Sonar issue was live under two keys after its file changed: PR #4 duplicated #3, PR #9 duplicated #8, and #11/#13/#14 were opened from stale bases. Fixed in P12b (57b4b39). Run 3 closed the stale PRs with a comment and kept their branches.
- **12:12** Error from crew on 1a03b9d338: workflow failed in GATE_PASSED; the next run resumes it. S8786 in src/tirion.ts later ended refused (superseded by 90788e32d9 (file changed since it was queued)).
- **12:25** [S2310 in src/git.ts: retired, not run again (superseded by a7db76d453 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ3Pz3OZibHMZBv&open=AaKNsjZ3Pz3OZibHMZBv)
- **12:25** [S8786 in src/tirion.ts: retired, not run again (superseded by 90788e32d9 (file changed since it was queued)). PR #14 closed (superseded), branch kept.](https://github.com/duongnq2798/proofshift/pull/14)
- **12:25** [S8786 in src/tirion.ts: retired, not run again (superseded by 90788e32d9 (file changed since it was queued)). PR #13 closed (superseded), branch kept.](https://github.com/duongnq2798/proofshift/pull/13)
- **12:25** 2 duplicate PRs closed (superseded). Cause: key included the file blob; fixed in P12b.
- **12:25** [S8786 in src/tirion.ts: retired, not run again (resolved upstream: no longer open in SonarQube). PR #11 closed (superseded), branch kept.](https://github.com/duongnq2798/proofshift/pull/11)
- **12:32** [S2310 in src/git.ts: retired, not run again (resolved upstream: no longer open in SonarQube). PR #17 closed (superseded), branch kept.](https://github.com/duongnq2798/proofshift/pull/17)
- **15:25** operator note, written 2026-12-20T15:44:09+07:00: Before the Timber run, a dry run showed the verify command 'npm test -- --workspace <pkg>' crashes on the target's Vitest 5, so every Timber issue would have been refused. Fixed in config before the run (c69de9c): root 'npm test', plus lint+test for source-scraper and texture-pipeline.
- **15:38** operator note, written 2026-12-20T15:44:12+07:00: PR #4 (e93fbd2a91) attempt 1 was built on the scan-time base 6a1305e, before PR #3 merged. SonarQube failed the PR gate on line 88, which PR #3 had already fixed on main, and attempt 2 repeated that fix. The rebase before merge made the final diff correct, but it cost one Tirion round. Fixed in P12d.
- **15:38** [S2871 in orchestrator/src/vlm-views.ts: Sonar gate failed on PR #4 (new_reliability_rating). We fixed it and merged.](https://github.com/duongnq2798/timber-nightshift-target/pull/4)
- **15:55** [S8786 in orchestrator/src/vlm-views.ts: retired, not run again (superseded by 2003e6e76d (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-duJ7EgO8WESuen&open=AaKNU-duJ7EgO8WESuen)
- **15:55** [S2871 in orchestrator/src/vlm-views.ts: retired, not run again (superseded by 3298a1fc64 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-duJ7EgO8WESuep&open=AaKNU-duJ7EgO8WESuep)
- **15:56** operator note, written 2026-12-20T16:06:36+07:00: Keys 68eda475c6, 1b62d55f88, 67c304cffc were refused by a false regression: the base checkout for the chua-mot-cot silhouette baseline did not link orchestrator/node_modules, so the baseline crashed (ERR_MODULE_NOT_FOUND) and counted 2 defects against a healthy head of 8. Fixed in P12f (d39a697); requeued.
- **15:56** [S2871 in source-scraper/src/report.ts: Attempt failed before the PR (behavior gate failed: make monument/silhouette-gate MONUMENT=chua-mot-cot). We fixed it and merged.](https://github.com/duongnq2798/timber-nightshift-target/pull/8)
- **15:57** [S2871 in source-scraper/src/report.ts: Attempt failed before the PR (behavior gate failed: make monument/silhouette-gate MONUMENT=chua-mot-cot). We fixed it and merged.](https://github.com/duongnq2798/timber-nightshift-target/pull/8)
- **15:59** [S2871 in source-scraper/src/report.ts: Attempt failed before the PR (behavior gate failed: make monument/silhouette-gate MONUMENT=chua-mot-cot). We fixed it and merged.](https://github.com/duongnq2798/timber-nightshift-target/pull/9)
- **15:59** [S2871 in source-scraper/src/report.ts: Attempt failed before the PR (Tirion ended with ok (exit 0) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/timber-nightshift-target/pull/9)
- **16:00** [S2871 in source-scraper/src/report.ts: Attempt failed before the PR (behavior gate failed: make monument/silhouette-gate MONUMENT=chua-mot-cot). Tirion made no changes; the issue was already fixed in #8.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fAJ7EgO8WESuey&open=AaKNU-fAJ7EgO8WESuey)
- **16:01** [S2871 in source-scraper/src/report.ts: Attempt failed before the PR (Tirion ended with ok (exit 0) and left no change.). Tirion made no changes; the issue was already fixed in #8.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fAJ7EgO8WESuey&open=AaKNU-fAJ7EgO8WESuey)
- **16:16** [S2871 in source-scraper/src/report.ts: an operator requeued it after we refused it (reason: false regression from a crashed baseline (P12f fixed it)).](https://github.com/duongnq2798/timber-nightshift-target/pull/8)
- **16:23** operator note, written 2026-12-20T16:24:49+07:00: 67c304cffc (S2871, report.ts:117) ended 'Tirion made no changes': PR #9 had already fixed line 117 together with line 116, and SonarQube had not analysed the new main yet. SonarQube later showed no S2871 left in report.ts. Fixed in P12g.
- **16:37** Crash. This is the last ledger entry before the kill. In flight: S8786 in orchestrator/src/detail/research-loop.ts.
- **16:37** We restarted after 4s down. We resumed cleanly: everything in flight reached MERGED or REFUSED with no error.
  - Reconcile 04c53b37c5: start: not started yet
  - Reconcile 079306f9a3: start: not started yet
  - Reconcile 0a95ab5373: start: not started yet
  - Reconcile 0b369f571b: start: not started yet
  - Reconcile 0dadacf4cc: start: not started yet
  - Reconcile 2003e6e76d: start: not started yet
  - Reconcile 3298a1fc64: start: not started yet
  - Reconcile 36544e532c: start: not started yet
  - Reconcile 36a241bc5f: start: not started yet
  - Reconcile 39bc651321: start: not started yet
  - Reconcile 40d2bd24fb: start: not started yet
  - Reconcile 41bfb643c5: start: not started yet
  - Reconcile 458b60f276: start: not started yet
  - Reconcile 47973cd2ad: start: not started yet
  - Reconcile 493cb3eadb: start: not started yet
  - Reconcile 49b0e1a430: start: not started yet
  - Reconcile 4db01f7ec8: start: not started yet
  - Reconcile 5ab62faf60: start: not started yet
  - Reconcile 5dd89d9b3e: start: not started yet
  - Reconcile 6484f52be7: start: not started yet
  - Reconcile 658d8550d6: start: not started yet
  - Reconcile 6b261adbc3: start: not started yet
  - Reconcile 72166fe1a1: start: not started yet
  - Reconcile 7279b0ef2c: resumeTirion: no trailer commit, clean worktree: resume Tirion
  - Reconcile 76415bc4bf: start: not started yet
  - Reconcile 7954c9e5d6: start: not started yet
  - Reconcile 79a928df5b: start: not started yet
  - Reconcile 7ab2642941: start: not started yet
  - Reconcile 82cc622a0d: start: not started yet
  - Reconcile 885c601a66: start: not started yet
  - Reconcile 8f8a0fd0dc: start: not started yet
  - Reconcile 9391c342d5: start: not started yet
  - Reconcile aea1bae6b6: start: not started yet
  - Reconcile b38cc46019: start: not started yet
  - Reconcile b55fad7ee5: start: not started yet
  - Reconcile c8b5115906: start: not started yet
  - Reconcile d44a69bf67: start: not started yet
  - Reconcile d9ad904975: start: not started yet
  - Reconcile daf9632ce5: start: not started yet
  - Reconcile df11e446d9: start: not started yet
  - Reconcile e804f1d9f0: start: not started yet
  - Reconcile eb66fd0ab6: start: not started yet
  - Reconcile fad71e95bd: start: not started yet
  - Reconcile fde99cb714: start: not started yet
  - Reconcile skipped 28 issues that were already done.
- **16:41** [S8786 in orchestrator/src/detail/research-loop.ts: retired, not run again (resolved upstream: no longer open in SonarQube).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-diJ7EgO8WESuei&open=AaKNU-diJ7EgO8WESuei)
- **16:47** Crash. This is the last ledger entry before the kill. In flight: S8786 in orchestrator/src/executors.ts.
- **16:47** We restarted after 5s down. We resumed cleanly: everything in flight reached MERGED or REFUSED with no error.
  - Reconcile 458b60f276: pollGate: PR #11 still open
  - Reconcile skipped 30 issues that were already done.
- **16:56** [S8786 in orchestrator/src/research/fetch-proof.ts: retired, not run again (superseded by 79620298e6 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dRJ7EgO8WESueY&open=AaKNU-dRJ7EgO8WESueY)
- **16:58** Crash. This is the last ledger entry before the kill. In flight: S8786 in orchestrator/src/research/judge.ts.
- **16:58** We restarted after 5s down. We resumed cleanly: everything in flight reached MERGED or REFUSED with no error.
  - Reconcile 46fa62741b: start: not started yet
  - Reconcile 79620298e6: start: not started yet
  - Reconcile 7ab2642941: openPr: no remote branch and no PR
  - Reconcile skipped 33 issues that were already done.
- **17:09** [S8786 in orchestrator/src/research/pipeline.ts: an operator requeued it after we refused it (reason: setup was killed by the plug-test's own shutdown, not a real failure (P12k)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)

## What we refused to touch

We left 20 issues alone.

- [3b6923f5d3, 0e4b726ae5 · S4036 in src/verify.ts — needs a human: rules: S4036 (PATH) outside test/ and scripts/](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ7Pz3OZibHMZBy&open=AaKNsjZ7Pz3OZibHMZBy)
- [626257bd08 · S8707 in scripts/gpu/neural-depth-relief.py — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fQJ7EgO8WESue5&open=AaKNU-fQJ7EgO8WESue5)
- [5251eeea6b · S8707 in scripts/gpu/neural-depth-relief.py — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fQJ7EgO8WESue6&open=AaKNU-fQJ7EgO8WESue6)
- [0579427f24 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufF&open=AaKNU-fcJ7EgO8WESufF)
- [d7803a0645 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufE&open=AaKNU-fcJ7EgO8WESufE)
- [e2f0785bcd · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufD&open=AaKNU-fcJ7EgO8WESufD)
- [8ecb6a4039 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufC&open=AaKNU-fcJ7EgO8WESufC)
- [c147b56ad5 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufB&open=AaKNU-fcJ7EgO8WESufB)
- [a5f89d2bdc · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufG&open=AaKNU-fcJ7EgO8WESufG)
- [9b30ea8954 · S8543 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufH&open=AaKNU-fcJ7EgO8WESufH)
- [3d1bc0eb11 · S2871 in model-builder/src/check.ts — needs a human: rules: next to a refused path (model-builder/src/check.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ciJ7EgO8WESueG&open=AaKNU-ciJ7EgO8WESueG)
- [1d1afdbef0 · S2871 in model-builder/src/hypergraph.ts — needs a human: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bGJ7EgO8WESueD&open=AaKNU-bGJ7EgO8WESueD)
- [dd9842d99d · S2871 in model-builder/src/hypergraph.ts — needs a human: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bHJ7EgO8WESueE&open=AaKNU-bHJ7EgO8WESueE)
- [beada629b8 · S2871 in model-builder/src/hypergraph.ts — needs a human: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bHJ7EgO8WESueF&open=AaKNU-bHJ7EgO8WESueF)
- [df7718b9e2 · S8786 in model-builder/src/vlm-diff.ts — needs a human: rules: next to a refused path (model-builder/src/vlm-diff.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ckJ7EgO8WESueH&open=AaKNU-ckJ7EgO8WESueH)
- [7af6e86f1a · S5443 in scripts/build-og-card.mjs — needs a human: rules: CRITICAL vulnerability needs a human](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fUJ7EgO8WESue7&open=AaKNU-fUJ7EgO8WESue7)
- [922677f47f · S5145 in model-builder/src/vlm-diff.ts — needs a human: rules: next to a refused path (model-builder/src/vlm-diff.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ckJ7EgO8WESueI&open=AaKNU-ckJ7EgO8WESueI)
- [b38cc46019 · S8786 in orchestrator/src/research/pipeline.ts — superseded by 0484579cb4 (file changed since it was queued)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)
- [079306f9a3 · S8786 in orchestrator/src/research/pipeline.ts — superseded by 800d4ae7ac (file changed since it was queued)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- [305e896ca4, 46fa62741b · S4036 in orchestrator/src/executors.ts — needs a human: S4036 flags the bare "make" lookup in spawn(), which depends on PATH. A real fix means choosing an absolute make path or a trusted-PATH policy, which changes how the executor finds its…](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dsJ7EgO8WESuel&open=AaKNU-dsJ7EgO8WESuel)

## Receipt

| What | Value |
| --- | --- |
| Crew runs | 13 runs |
| Run 1 | 11:28 → 11:31 (3m22s), ended by signal |
| Run 2 | 11:42 → 12:12 (29m43s), ended by signal |
| Run 3 | 12:25 → 12:32 (7m01s), ended by backlog-empty |
| Run 4 | 15:25 → 15:42 (16m36s), ended by max-issues |
| Run 5 | 15:55 → 16:01 (5m32s), ended by max-issues |
| Run 6 | 16:06 → 16:15 (8m34s), ended by max-issues |
| Run 7 | 16:16 → 16:23 (6m58s), ended by max-issues |
| Run 8 | 16:36 → 16:37 (39s), killed (no finish entry) |
| Run 9 | 16:37 → 16:41 (4m01s), ended by max-issues |
| Run 10 | 16:45 → 16:47 (1m56s), killed (no finish entry) |
| Run 11 | 16:47 → 16:52 (4m59s), ended by max-issues |
| Run 12 | 16:56 → 16:58 (1m48s), killed (no finish entry) |
| Run 13 | 16:58 → 17:00 (2m05s), ended by signal |
| Working time (sum of the crew runs) | 1h33m |
| First event to last event (includes idle time between runs) | 5h41m |
| Down after a crash | 13s |
| Waiting on SonarQube | 32m38s |
| Working vs waiting (time we were up) | 65% working, 35% waiting |
| Tirion runs | 45 |
| Omega triage | 81 calls, rule-based, $0, no model tokens |
| Tirion | $2.29 known + 4 runs of unknown cost (before the P12a fix) · tokens unknown (Tirion reports USD only) |
| Total spend | $2.29 + unknown |
