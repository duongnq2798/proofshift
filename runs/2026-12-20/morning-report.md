# Night-shift handover · 2026-12-20

**Night shift 1h04m · 11 Sonar issues fixed (13 PRs merged, 2 of them duplicate no-ops) · 1 refused · 0 still open · no crashes · $1.01 + unknown**

## Needs you

- [S4036 in src/verify.ts: needs a human decision: PATH handling in verify.ts](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ7Pz3OZibHMZBy&open=AaKNsjZ7Pz3OZibHMZBy)

## What shipped

We merged 13 PRs: 11 fixed a Sonar issue, 2 were duplicates of an earlier merge and changed nothing.

| PR | Rule | File | Δ cognitive complexity | Sonar PR gate | Behavior gate | Tirion attempts | Cost | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [#1](https://github.com/duongnq2798/proofshift/pull/1) | S2871 | src/plug-probe.ts | 3 → 3 (0) | passed | pass | 2 | unknown | fixed |
| [#2](https://github.com/duongnq2798/proofshift/pull/2) | S2871 | src/git.ts | 40 → 40 (0) | passed | pass | 1 | $0.03 | fixed |
| [#3](https://github.com/duongnq2798/proofshift/pull/3) | S2871 | src/plug-probe.ts | 3 → 3 (0) | passed | pass | 1 | $0.03 | fixed |
| [#4](https://github.com/duongnq2798/proofshift/pull/4) | S2871 | src/plug-probe.ts | 3 → 0 (-3) | passed (after 1 failed) | pass | 2 | $0.08 | duplicate of #3 (no-op) |
| [#5](https://github.com/duongnq2798/proofshift/pull/5) | S2871 | src/store.ts | 20 → 22 (+2) | passed | pass | 1 | $0.04 | fixed |
| [#6](https://github.com/duongnq2798/proofshift/pull/6) | S2871 | src/verify.ts | 42 → 42 (0) | passed | pass | 1 | $0.05 | fixed |
| [#7](https://github.com/duongnq2798/proofshift/pull/7) | S8786 | src/ledger-format.ts | 5 → 10 (+5) | passed | pass | 2 | $0.21 | fixed |
| [#8](https://github.com/duongnq2798/proofshift/pull/8) | S8786 | src/report-format.ts | 11 → 11 (0) | passed | pass | 1 | $0.05 | fixed |
| [#9](https://github.com/duongnq2798/proofshift/pull/9) | S8786 | src/report-format.ts | 13 → 0 (-13) | passed | pass | 1 | $0.03 | duplicate of #8 (no-op) |
| [#10](https://github.com/duongnq2798/proofshift/pull/10) | S8786 | src/sonar.ts | 22 → 24 (+2) | passed | pass | 1 | $0.03 | fixed |
| [#12](https://github.com/duongnq2798/proofshift/pull/12) | S8786 | src/tirion.ts | 25 → 30 (+5) | passed | pass | 1 | $0.05 | fixed |
| [#15](https://github.com/duongnq2798/proofshift/pull/15) | S8786 | src/tirion.ts | 30 → 30 (0) | passed | pass | 1 | $0.04 | fixed |
| [#16](https://github.com/duongnq2798/proofshift/pull/16) | S2310 | src/git.ts | 44 → 44 (0) | passed | pass | 1 | $0.03 | fixed |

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

After is Sonar's latest analysis of the base branch when the shift ended. Merges Sonar had not analysed yet are not in it.

## What broke, and what we did about it

- **11:29** [S2871 in src/git.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). Attempt refused by a pipeline bug (Tirion's result file was missing, before the P12a fix); the issue was fixed later in #2.](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ3Pz3OZibHMZBu&open=AaKNsjZ3Pz3OZibHMZBu)
- **11:30** [S2871 in src/plug-probe.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/proofshift/pull/1)
- **11:31** operator note, written 2026-12-20T12:47:32+07:00: Stopped run 1 by hand (SIGINT). Every Tirion run ended attempt_failed: the result-file folder did not exist, so we read no result, and Tirion's sandbox cannot run our git tests. A correct one-line diff was thrown away. Fixed in P12a (c7e8a62).
- **11:42** operator note, written 2026-12-20T12:47:35+07:00: The requeue of 71c92f021a did not take effect (no requeued event in the ledger). The same Sonar issue was fixed anyway in PR #2 under a new key.
- **11:47** [S2871 in src/plug-probe.ts: Sonar gate failed on PR #4 (new_reliability_rating). Merged as a no-op: duplicate of #3.](https://github.com/duongnq2798/proofshift/pull/4)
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

## What we refused to touch

We left 1 issue alone.

- [3b6923f5d3, 0e4b726ae5 · S4036 in src/verify.ts — needs a human: rules: S4036 (PATH) outside test/ and scripts/](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ7Pz3OZibHMZBy&open=AaKNsjZ7Pz3OZibHMZBy)

## Receipt

| What | Value |
| --- | --- |
| Total runtime | 1h04m |
| Crew runs | 3 runs, 40m06s in total |
| Run 1 | 11:28 → 11:31 (3m22s), ended by signal |
| Run 2 | 11:42 → 12:12 (29m43s), ended by signal |
| Run 3 | 12:25 → 12:32 (7m01s), ended by backlog-empty |
| Down after a crash | 0s |
| Waiting on SonarQube | 14m59s |
| Working vs waiting (time we were up) | 77% working, 23% waiting |
| Tirion runs | 24 |
| Omega triage | 21 calls, rule-based, $0, no model tokens |
| Tirion | $1.01 known + 4 runs of unknown cost (before the P12a fix) · tokens unknown (Tirion reports USD only) |
| Total spend | $1.01 + unknown |
