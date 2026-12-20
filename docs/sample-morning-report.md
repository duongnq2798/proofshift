# Night-shift handover · 2026-12-22

> Sample built from test data (test/fixtures/report-fixture.ts), not from a real night. Every issue, number and link in it is made up.

**Night shift 7h00m · 3 fixed & merged · 4 refused · 1 still open · 1 crash at 03:12, resumed cleanly · $0.71**

## Needs you

- [Something failed oddly on S2871 in src/util.ts (now SONAR_PENDING): workflow cancelled in SONAR_PENDING; the next run resumes it](https://github.com/owner/timber/pull/14)
- [We refused S6544 in src/api.ts: needs a human: changes the public API. It needs your decision.](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-f6f6f6f6f6&open=AX-f6f6f6f6f6)
- [We refused S4144 in src/auth.ts: retries exhausted (Tirion ended with permission_fail (exit 4) and left no change.). It needs your decision.](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-e5e5e5e5e5&open=AX-e5e5e5e5e5)

1 more item below; we kept this list to 3.

## What shipped

We merged 3 PRs.

| PR | Rule | File | Δ cognitive complexity | Sonar PR gate | Behavior gate | Tirion attempts | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [#11](https://github.com/owner/timber/pull/11) | S2871 | src/sort.ts | 40 → 31 (-9) | passed | pass, no-regression 8 → 8 defects | 1 | $0.09 |
| [#12](https://github.com/owner/timber/pull/12) | S3776 | src/parse.ts | 22 → 17 (-5) | passed (after 1 failed) | pass, no-regression 8 → 8 defects | 2 | $0.20 |
| [#13](https://github.com/owner/timber/pull/13) | S1192 | src/render.ts | unknown | passed | pass, no-regression 8 → 8 defects | 1 | $0.11 |

Δ is the file's cognitive complexity in the PR analysis minus its value on the base branch. Unknown means Sonar gave us no number.

## Before → after

### timber

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 4200 | 4200 | 0 |
| bugs | 3 | 3 | 0 |
| vulnerabilities | 1 | 1 | 0 |
| code_smells | 118 | 109 | -9 |
| cognitive_complexity | 912 | 884 | -28 |
| sqale_rating | B | B | unchanged |
| reliability_rating | B | B | unchanged |
| security_rating | A | unknown | unknown |

After is Sonar's latest analysis of the base branch when the shift ended. Merges Sonar had not analysed yet are not in it.

## What broke, and what we did about it

- **23:07** [S3776 in src/parse.ts: Sonar gate failed on PR #12 (new_violations). We fixed it and merged.](https://github.com/owner/timber/pull/12)
- **23:34** S4144 in src/auth.ts: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **23:34** [S4144 in src/auth.ts: Attempt failed before the PR (Tirion ended with permission_fail (exit 4) and left no change.). Final outcome: refused.](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-e5e5e5e5e5&open=AX-e5e5e5e5e5)
- **23:38** S4144 in src/auth.ts: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **23:38** [S4144 in src/auth.ts: Attempt failed before the PR (Tirion ended with permission_fail (exit 4) and left no change.). Final outcome: refused.](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-e5e5e5e5e5&open=AX-e5e5e5e5e5)
- **00:38** [S3358 in src/mesh.ts: Attempt failed before the PR (behavior gate failed: make monument/silhouette-gate MONUMENT=khue-van-cac). Final outcome: refused.](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-88b8b8b8b8&open=AX-88b8b8b8b8)
- **00:45** [S3358 in src/mesh.ts: Attempt failed before the PR (behavior gate failed: make monument/silhouette-gate MONUMENT=khue-van-cac). Final outcome: refused.](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-88b8b8b8b8&open=AX-88b8b8b8b8)
- **03:12** Crash. This is the last ledger entry before the kill. In flight: S1192 in src/render.ts.
- **03:14** We restarted after 2m30s down. We resumed cleanly: everything in flight reached MERGED or REFUSED with no error.
  - Reconcile d4d4d4d4d4: resume: no commit with the key trailer yet; tirion --resume ps-d4d4d4d4d4
  - Reconcile skipped 6 issues that were already done.
- **05:00** Error from crew on a7a7a7a7a7: workflow cancelled in SONAR_PENDING; the next run resumes it

## What we refused to touch

We left 4 issues alone.

- [c3c3c3c3c3 · S1854 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-c3c3c3c3c3&open=AX-c3c3c3c3c3)
- [f6f6f6f6f6 · S6544 in src/api.ts — needs a human: changes the public API](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-f6f6f6f6f6&open=AX-f6f6f6f6f6)
- [e5e5e5e5e5 · S4144 in src/auth.ts — retries exhausted (Tirion ended with permission_fail (exit 4) and left no change.)](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-e5e5e5e5e5&open=AX-e5e5e5e5e5)
- [88b8b8b8b8 · S3358 in src/mesh.ts — behavior regression, retries exhausted (behavior gate failed: make monument/silhouette-gate MONUMENT=khue-van-cac)](https://sonarcloud.io/project/issues?id=owner_timber&issues=AX-88b8b8b8b8&open=AX-88b8b8b8b8)

## Receipt

| What | Value |
| --- | --- |
| Total runtime | 7h00m |
| Down after a crash | 2m30s |
| Waiting on SonarQube | 1h16m |
| Working vs waiting (time we were up) | 82% working, 18% waiting |
| Tirion runs | 9 |
| Triage | model |
| Omega triage calls | 7 |
| Omega (triage) | $0.01 · 12900 tokens |
| Tirion | $0.69 · tokens unknown (Tirion reports USD only) |
| Total spend | $0.71 |
