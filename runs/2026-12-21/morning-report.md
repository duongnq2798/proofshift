# Night-shift handover · 2026-12-21

**8 crew runs, shift 8h13m, of which 4h22m working (53%), 3h50m idle · 60 PRs merged · 57 Sonar issues closed · 2 merges did not close their issues · 1 merge unknown · 69 refused · 0 still open · 3 resolved upstream · no crashes · $4.75 + unknown**

## Needs you

- [express: the quality gate of the base branch (main) is red since the analysis of 10:33. Now: new_duplicated_lines_density 12.0 (error if > 3).](https://sonarcloud.io/summary/new_code?id=duongnq2798_express-nightshift-target&branch=main)
- Something failed oddly: measures_start express: fetch failed
- [S8786 in examples/markdown/index.js: needs a human decision: The flagged regex /\{([^}]+)\}/g is only super-linear on input with many unclosed '{', and the listed checks (lint and npm test) would not verify that a rewritten pattern still substit…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwmkzAHrD9iMXwmI&open=AaKWEwmkzAHrD9iMXwmI)

11 more items below; we kept this list to 3.

## What shipped

We merged 60 PRs: 57 closed a Sonar issue, 2 did not close the Sonar issue, 1 unknown.

| PR | Rule | File | Δ cognitive complexity | Sonar PR gate | Behavior gate | Tirion attempts | Cost | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [#14](https://github.com/duongnq2798/timber-nightshift-target/pull/14) | S8786 | orchestrator/src/research/pipeline.ts | 61 → 61 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#15](https://github.com/duongnq2798/timber-nightshift-target/pull/15) | S8786 | orchestrator/src/research/pipeline.ts | 61 → 61 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#16](https://github.com/duongnq2798/timber-nightshift-target/pull/16) | S2871 | orchestrator/src/vlm-views.ts | 75 → 75 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.10 | fixed |
| [#17](https://github.com/duongnq2798/timber-nightshift-target/pull/17) | S8786 | src/lib/facts.ts | 6 → 12 (+6) | passed | pass, no-regression 9 → 9 defects | 1 | $0.08 | fixed |
| [#18](https://github.com/duongnq2798/proofshift/pull/18) | S2871 | src/report.ts | 31 → 31 (0) | passed | pass | 1 | $0.05 | unknown |
| [#18](https://github.com/duongnq2798/timber-nightshift-target/pull/18) | S8786 | orchestrator/src/research/fetch-proof.ts | 16 → 20 (+4) | passed | pass, no-regression 9 → 9 defects | 1 | $0.06 | fixed |
| [#19](https://github.com/duongnq2798/timber-nightshift-target/pull/19) | S8786 | orchestrator/src/research/pipeline.ts | 61 → 61 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.06 | did not close the Sonar issue (closed later by #26) |
| [#20](https://github.com/duongnq2798/timber-nightshift-target/pull/20) | S8786 | orchestrator/src/research/pipeline.ts | 61 → 61 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | did not close the Sonar issue (still open) |
| [#21](https://github.com/duongnq2798/timber-nightshift-target/pull/21) | S8786 | orchestrator/src/research/router.ts | 78 → 78 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#24](https://github.com/duongnq2798/timber-nightshift-target/pull/24) | S8786 | orchestrator/src/research/stage0-runner.ts | 71 → 71 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#25](https://github.com/duongnq2798/timber-nightshift-target/pull/25) | S8786 | orchestrator/src/research/stage0-runner.ts | 71 → 71 (0) | passed | pass, no-regression 9 → 9 defects | 2 | $0.16 | fixed |
| [#26](https://github.com/duongnq2798/timber-nightshift-target/pull/26) | S8786 | orchestrator/src/research/pipeline.ts | 61 → 73 (+12) | passed | pass, no-regression 9 → 9 defects | 1 | $0.08 | fixed |
| [#27](https://github.com/duongnq2798/timber-nightshift-target/pull/27) | S8786 | orchestrator/src/research/router.ts | 78 → 80 (+2) | passed | pass, no-regression 9 → 9 defects | 1 | $0.08 | fixed |
| [#28](https://github.com/duongnq2798/timber-nightshift-target/pull/28) | S8786 | orchestrator/src/research/stage0-runner.ts | 71 → 71 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#30](https://github.com/duongnq2798/timber-nightshift-target/pull/30) | S8786 | orchestrator/src/research/wikimedia.ts | 72 → 76 (+4) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#29](https://github.com/duongnq2798/timber-nightshift-target/pull/29) | S8786 | orchestrator/src/research/tinyfish.ts | 34 → 36 (+2) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#4](https://github.com/duongnq2798/express-nightshift-target/pull/4) | S7773 | examples/resource/index.js | 3 → 3 (0) | passed | pass | 1 | $0.07 | fixed |
| [#5](https://github.com/duongnq2798/express-nightshift-target/pull/5) | S7773 | examples/params/index.js | 5 → 5 (0) | passed | pass | 1 | $0.06 | fixed |
| [#3](https://github.com/duongnq2798/express-nightshift-target/pull/3) | S2871 | test/app.router.js | 24 → 24 (0) | passed | pass | 3 | $0.29 | fixed |
| [#34](https://github.com/duongnq2798/timber-nightshift-target/pull/34) | S8786 | orchestrator/src/research/planner.ts | 50 → 50 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#7](https://github.com/duongnq2798/express-nightshift-target/pull/7) | S2871 | test/app.router.js | 24 → 24 (0) | passed | pass | 1 | $0.08 | fixed |
| [#33](https://github.com/duongnq2798/timber-nightshift-target/pull/33) | S8786 | orchestrator/src/vlm-client.ts | 35 → 40 (+5) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#8](https://github.com/duongnq2798/express-nightshift-target/pull/8) | S2871 | test/app.router.js | 24 → 24 (0) | passed | pass | 3 | $0.08 + unknown | fixed |
| [#9](https://github.com/duongnq2798/express-nightshift-target/pull/9) | S2871 | test/app.router.js | 24 → 24 (0) | passed | pass | 3 | $0.06 + unknown | fixed |
| [#10](https://github.com/duongnq2798/express-nightshift-target/pull/10) | S2871 | test/app.router.js | 24 → 24 (0) | passed | pass | 3 | $0.07 + unknown | fixed |
| [#11](https://github.com/duongnq2798/express-nightshift-target/pull/11) | S2871 | test/app.router.js | 24 → 24 (0) | passed | pass | 3 | $0.06 + unknown | fixed |
| [#12](https://github.com/duongnq2798/express-nightshift-target/pull/12) | S2871 | test/app.router.js | 24 → 24 (0) | passed | pass | 1 | $0.06 | fixed |
| [#13](https://github.com/duongnq2798/express-nightshift-target/pull/13) | S7773 | examples/params/index.js | 5 → 5 (0) | passed | pass | 1 | $0.04 | fixed |
| [#14](https://github.com/duongnq2798/express-nightshift-target/pull/14) | S7773 | examples/resource/index.js | 3 → 3 (0) | passed | pass | 1 | $0.08 | fixed |
| [#15](https://github.com/duongnq2798/express-nightshift-target/pull/15) | S7773 | lib/response.js | 141 → 141 (0) | passed | pass | 3 | $0.07 + unknown | fixed |
| [#16](https://github.com/duongnq2798/express-nightshift-target/pull/16) | S7773 | lib/utils.js | 22 → 22 (0) | passed | pass | 3 | $0.05 + unknown | fixed |
| [#17](https://github.com/duongnq2798/express-nightshift-target/pull/17) | S7773 | test/app.param.js | 18 → 18 (0) | passed | pass | 3 | $0.06 + unknown | fixed |
| [#18](https://github.com/duongnq2798/express-nightshift-target/pull/18) | S7773 | test/app.param.js | 18 → 18 (0) | passed | pass | 3 | $0.06 + unknown | fixed |
| [#19](https://github.com/duongnq2798/express-nightshift-target/pull/19) | S7773 | test/res.cookie.js | 0 → 0 (0) | passed | pass | 3 | $0.07 + unknown | fixed |
| [#20](https://github.com/duongnq2798/express-nightshift-target/pull/20) | S7773 | test/res.status.js | 0 → 0 (0) | passed | pass | 3 | $0.06 + unknown | fixed |
| [#21](https://github.com/duongnq2798/express-nightshift-target/pull/21) | S7773 | test/Router.js | 29 → 29 (0) | passed | pass | 3 | $0.07 + unknown | fixed |
| [#22](https://github.com/duongnq2798/express-nightshift-target/pull/22) | S5332 | test/res.redirect.js | 0 → 0 (0) | passed | pass | 3 | $0.08 + unknown | fixed |
| [#23](https://github.com/duongnq2798/express-nightshift-target/pull/23) | S9383 | examples/search/index.js | 2 → 2 (0) | passed | pass | 3 | $0.05 + unknown | fixed |
| [#24](https://github.com/duongnq2798/express-nightshift-target/pull/24) | S4649 | examples/search/public/index.html | 0 → 0 (0) | passed | pass | 3 | $0.07 + unknown | fixed |
| [#25](https://github.com/duongnq2798/express-nightshift-target/pull/25) | InputWithoutLabelCheck | examples/search/public/index.html | 0 → 0 (0) | passed | pass | 3 | $0.07 + unknown | fixed |
| [#35](https://github.com/duongnq2798/timber-nightshift-target/pull/35) | S8786 | orchestrator/src/research/wikipedia.ts | 26 → 33 (+7) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#36](https://github.com/duongnq2798/timber-nightshift-target/pull/36) | S8786 | orchestrator/src/vlm-critic.ts | 18 → 18 (0) | passed | pass, no-regression 9 → 9 defects | 2 | $0.17 | fixed |
| [#37](https://github.com/duongnq2798/timber-nightshift-target/pull/37) | S8786 | orchestrator/src/vlm-runner.ts | 35 → 35 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.07 | fixed |
| [#38](https://github.com/duongnq2798/timber-nightshift-target/pull/38) | S8786 | orchestrator/src/vlm-views.ts | 75 → 79 (+4) | passed | pass, no-regression 9 → 9 defects | 1 | $0.06 | fixed |
| [#39](https://github.com/duongnq2798/timber-nightshift-target/pull/39) | S8786 | source-scraper/src/clean.ts | 55 → 59 (+4) | passed | pass, no-regression 9 → 9 defects | 1 | $0.07 | fixed |
| [#40](https://github.com/duongnq2798/timber-nightshift-target/pull/40) | S8786 | source-scraper/src/extract.ts | 77 → 81 (+4) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#41](https://github.com/duongnq2798/timber-nightshift-target/pull/41) | S8786 | source-scraper/src/nexus.ts | 27 → 27 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#42](https://github.com/duongnq2798/timber-nightshift-target/pull/42) | S8786 | source-scraper/src/nexus.ts | 27 → 27 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#43](https://github.com/duongnq2798/timber-nightshift-target/pull/43) | S8786 | texture-pipeline/src/vlm-eval.ts | 52 → 53 (+1) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#44](https://github.com/duongnq2798/timber-nightshift-target/pull/44) | S4036 | scripts/capture-v4.mjs | 16 → 16 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#45](https://github.com/duongnq2798/timber-nightshift-target/pull/45) | S4036 | scripts/capture.mjs | 27 → 27 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#46](https://github.com/duongnq2798/timber-nightshift-target/pull/46) | S5145 | scripts/generate-kvc-roof-sculpts.mjs | 166 → 166 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#47](https://github.com/duongnq2798/timber-nightshift-target/pull/47) | S5145 | scripts/generate-kvc-roof-sculpts.mjs | 166 → 166 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#48](https://github.com/duongnq2798/timber-nightshift-target/pull/48) | S7767 | scripts/bake-textures.mjs | 117 → 117 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#49](https://github.com/duongnq2798/timber-nightshift-target/pull/49) | S7767 | scripts/bake-textures.mjs | 117 → 117 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#50](https://github.com/duongnq2798/timber-nightshift-target/pull/50) | S3923 | scripts/build-og-card.mjs | 17 → 16 (-1) | passed | pass, no-regression 9 → 9 defects | 1 | $0.03 | fixed |
| [#51](https://github.com/duongnq2798/timber-nightshift-target/pull/51) | S7767 | src/geometry/lotus.tsx | 13 → 13 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#52](https://github.com/duongnq2798/timber-nightshift-target/pull/52) | S5145 | texture-pipeline/src/meshy-sculpts.ts | 91 → 91 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.05 | fixed |
| [#53](https://github.com/duongnq2798/timber-nightshift-target/pull/53) | S7737 | texture-pipeline/src/normalize-sculpt.ts | 93 → 93 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#19](https://github.com/duongnq2798/proofshift/pull/19) | S8786 | src/report-document.ts | 115 → 117 (+2) | passed | pass | 1 | $0.06 | fixed |

25 PRs merged on earlier days are in those days' reports.

Δ is the file's cognitive complexity in the PR analysis minus its value on the base branch. Unknown means Sonar gave us no number.

## Before → after

### timber

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 68957 | 69059 | +102 |
| bugs | 7 | 5 | -2 |
| vulnerabilities | 17 | 12 | -5 |
| code_smells | 32 | 3 | -29 |
| cognitive_complexity | 6401 | 6455 | +54 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | D | unchanged |
| security_rating | D | D | unchanged |
| Quality gate (base branch) | OK | OK | unchanged |

### proofshift

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 15993 | 17958 | +1965 |
| bugs | 1 | 0 | -1 |
| vulnerabilities | 1 | 1 | 0 |
| code_smells | 0 | 1 | +1 |
| cognitive_complexity | 1354 | 1494 | +140 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | A | better |
| security_rating | B | B | unchanged |
| Quality gate (base branch) | ERROR | OK | better |

### express

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 16192 | 16193 | +1 |
| bugs | 10 | 0 | -10 |
| vulnerabilities | 39 | 37 | -2 |
| code_smells | 24 | 12 | -12 |
| cognitive_complexity | 847 | 847 | 0 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | A | better |
| security_rating | E | E | unchanged |
| Quality gate (base branch) | unknown | ERROR | unknown |

After is Sonar's latest analysis of the base branch when the shift ended. Merges Sonar had not analysed yet are not in it.

## What broke, and what we did about it

- **05:23** operator note, written 2026-12-21T05:26:42+07:00: Operator error: this run was started from a shell without ~/.local/bin on PATH, so tirion was not found. b38cc46019 and 079306f9a3 were refused for that, not for anything in the issue; they will be requeued. The $1.00 of estimated unknown cost was never spent. P12l adds a Tirion preflight.
- **05:24** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). This record was refused; the issue was fixed in #26.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)
- **05:25** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). This record was refused; the issue was merged in #20.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- **05:31** [S8786 in orchestrator/src/research/pipeline.ts: an operator requeued it after we refused it (reason: refused because tirion was not on PATH (operator error, 05:23); retriage to exercise model triage (retriage)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)
- **05:42** [S8786 in orchestrator/src/research/pipeline.ts: retired, not run again (superseded by 0484579cb4 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)
- **05:42** [S8786 in orchestrator/src/research/pipeline.ts: retired, not run again (superseded by 800d4ae7ac (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- **07:50** Error from crew: measures_start express: fetch failed
- **08:03** [S2871 in test/app.router.js: Attempt failed before the PR (behavior gate failed: npm run lint; npm test). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/3)
- **08:03** [S2871 in test/app.router.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/3)
- **08:13** [S2871 in test/app.router.js: an operator requeued it after we refused it (reason: operator: worktree under .proofshift broke Express lint (ESLint picked up proofshift's flat config) and sendFile tests (dot-dir path); worktree_dir added in P12r).](https://github.com/duongnq2798/express-nightshift-target/pull/3)
- **08:18** Error from scout: proofshift: fetch failed
- **08:18** [S8786 in orchestrator/src/vlm-views.ts: retired, not run again (superseded by db0d2a3a28 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-duJ7EgO8WESuen&open=AaKNU-duJ7EgO8WESuen)
- **08:19** Error from crew on 89002a6a99: workflow failed in SONAR_PENDING; the next run resumes it. S2871 in test/app.router.js later ended merged as PR #3.
- **08:19** operator note, written 2026-12-21T09:25:57+07:00: operator: every express Tirion run in the 08:17 run ended in about 1 s with exit 1 and no result file; cause: worktree_dir (P12r) is outside the LocalSandbox root, so the command never started; the 37 unknown-cost runs ($9.25 estimated) never reached a model; fix in P12t
- **08:19** [S2871 in test/app.router.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/8)
- **08:19** Error from crew on e6e5742cf2: workflow failed in TIRION_RUNNING; the next run resumes it. S2871 in test/app.router.js later ended merged as PR #7.
- **08:20** [S2871 in test/app.router.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/10)
- **08:20** [S2871 in test/app.router.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). This record was refused; the issue was fixed in #12.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwiizAHrD9iMXwlm&open=AaKWEwiizAHrD9iMXwlm)
- **08:20** [S7773 in examples/params/index.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). This record was refused; the issue was fixed in #13.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwm-zAHrD9iMXwmM&open=AaKWEwm-zAHrD9iMXwmM)
- **08:20** Error from crew on 5d1c47de72: workflow failed in TIRION_RUNNING; the next run resumes it. S7773 in examples/params/index.js later ended merged as PR #5.
- **08:20** Error from crew on 7002d0bef0: workflow failed in QUEUED; the next run resumes it. S7773 in examples/resource/index.js later ended refused (superseded by 04b214a1b2 (file changed since it was queued)).
- **08:20** Error from crew on 7002d0bef0: workflow failed in TIRION_RUNNING; the next run resumes it. S7773 in examples/resource/index.js later ended refused (superseded by 04b214a1b2 (file changed since it was queued)).
- **08:20** Error from crew on f9f5e65ec1: workflow failed in QUEUED; the next run resumes it. S7773 in examples/resource/index.js later ended refused (superseded by 125baf5cf1 (file changed since it was queued)).
- **08:20** [S7773 in examples/resource/index.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). Final outcome: refused.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwmlzAHrD9iMXwmK&open=AaKWEwmlzAHrD9iMXwmK)
- **08:20** Error from crew on 59fcb25e3a: workflow failed in TIRION_RUNNING; the next run resumes it. S7773 in examples/resource/index.js later ended merged as PR #4.
- **08:20** [S7773 in lib/response.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/15)
- **08:20** [S7773 in lib/utils.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/16)
- **08:21** [S7773 in test/app.param.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/17)
- **08:21** [S7773 in test/res.cookie.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/19)
- **08:21** [S7773 in test/res.status.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/20)
- **08:21** [S7773 in test/Router.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/21)
- **08:21** [S5332 in test/res.redirect.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/22)
- **08:21** [S9383 in examples/search/index.js: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/23)
- **08:21** [S4649 in examples/search/public/index.html: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/24)
- **08:21** [InputWithoutLabelCheck in examples/search/public/index.html: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). We fixed it and merged.](https://github.com/duongnq2798/express-nightshift-target/pull/25)
- **08:24** Error from crew on 0484579cb4: workflow failed in QUEUED; the next run resumes it. S8786 in orchestrator/src/research/pipeline.ts later ended merged as PR #19.
- **08:32** Error from crew on c8b5115906: workflow failed in TIRION_RUNNING; the next run resumes it. S8786 in orchestrator/src/research/planner.ts later ended merged as PR #34.
- **08:37** Error from crew on 0a95ab5373: workflow failed in SONAR_PENDING; the next run resumes it. S8786 in orchestrator/src/research/router.ts later ended refused (superseded by 36932dab79 (file changed since it was queued)).
- **08:37** Error from crew on 4db01f7ec8: workflow failed in QUEUED; the next run resumes it. S8786 in orchestrator/src/research/stage0-runner.ts later ended refused (superseded by 60b9c53c5c (file changed since it was queued)).
- **08:38** Error from crew on eb66fd0ab6: workflow failed in QUEUED; the next run resumes it. S8786 in orchestrator/src/research/stage0-runner.ts later ended refused (resolved upstream: no longer open in SonarQube).
- **08:40** Error from crew on eb66fd0ab6: workflow failed in SONAR_PENDING; the next run resumes it. S8786 in orchestrator/src/research/stage0-runner.ts later ended refused (resolved upstream: no longer open in SonarQube).
- **08:44** Error from crew on daf9632ce5: workflow failed in QUEUED; the next run resumes it. S8786 in orchestrator/src/research/stage0-runner.ts later ended merged as PR #25.
- **08:46** [S8786 in orchestrator/src/research/stage0-runner.ts: Attempt failed before the PR (behavior gate failed: cd orchestrator && npm run lint && npm test). We fixed it and merged.](https://github.com/duongnq2798/timber-nightshift-target/pull/25)
- **08:49** Error from scout: proofshift: fetch failed
- **08:51** [S8786 in orchestrator/src/research/stage0-runner.ts: retired, not run again (superseded by 60b9c53c5c (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dXJ7EgO8WESuea&open=AaKNU-dXJ7EgO8WESuea)
- **08:51** [S8786 in orchestrator/src/research/router.ts: retired, not run again (superseded by 36932dab79 (file changed since it was queued)). PR #22 closed (superseded), branch kept.](https://github.com/duongnq2798/timber-nightshift-target/pull/22)
- **08:58** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (behavior gate failed: cd orchestrator && npm run lint && npm test). Attempt refused; the issue was merged later in #20.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- **08:59** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (Tirion ended with ok (exit 0) and left no change.). Attempt refused; the issue was merged later in #20.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- **09:11** Error from crew on 0dadacf4cc: workflow failed in SONAR_PENDING; the next run resumes it. S8786 in orchestrator/src/research/tinyfish.ts later ended merged as PR #29.
- **09:17** [S8786 in orchestrator/src/research/wikimedia.ts: retired, not run again (resolved upstream: no longer open in SonarQube). PR #31 closed (superseded), branch kept.](https://github.com/duongnq2798/timber-nightshift-target/pull/31)
- **09:20** Error from crew on 5ab62faf60: workflow failed in SONAR_PENDING; the next run resumes it. S8786 in orchestrator/src/research/wikimedia.ts later ended refused (superseded by a44f6af1b1 (file changed since it was queued)).
- **09:20** Error from crew on 36a241bc5f: workflow failed in QUEUED; the next run resumes it. S8786 in orchestrator/src/research/wikipedia.ts later ended merged as PR #35.
- **09:24** Error from crew on e804f1d9f0: workflow failed in SONAR_PENDING; the next run resumes it. S8786 in orchestrator/src/vlm-client.ts later ended merged as PR #33.
- **09:35** [InputWithoutLabelCheck in examples/search/public/index.html: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/25)
- **09:35** [S7773 in test/app.param.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/17)
- **09:35** [S2871 in test/app.router.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/8)
- **09:35** [S7773 in test/res.status.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/20)
- **09:35** [S7773 in test/Router.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/21)
- **09:35** [S5332 in test/res.redirect.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/22)
- **09:35** [S9383 in examples/search/index.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/23)
- **09:35** [S7773 in examples/params/index.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwm-zAHrD9iMXwmM&open=AaKWEwm-zAHrD9iMXwmM)
- **09:35** [S7773 in lib/utils.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/16)
- **09:35** [S7773 in lib/response.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/15)
- **09:35** [S4649 in examples/search/public/index.html: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/24)
- **09:35** [S7773 in examples/resource/index.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwmlzAHrD9iMXwmK&open=AaKWEwmlzAHrD9iMXwmK)
- **09:35** [S7773 in test/res.cookie.js: an operator requeued it after we refused it (reason: operator: refused only because the sandbox refused every express Tirion run before it started (worktree_dir outside the sandbox root); fixed in P12t).](https://github.com/duongnq2798/express-nightshift-target/pull/19)
- **09:36** [S8786 in orchestrator/src/research/wikimedia.ts: retired, not run again (superseded by a44f6af1b1 (file changed since it was queued)). PR #32 closed (superseded), branch kept.](https://github.com/duongnq2798/timber-nightshift-target/pull/32)
- **09:40** S7773 in examples/params/index.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **09:42** S7773 in examples/resource/index.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **09:43** Error from crew on 7002d0bef0: workflow failed in SONAR_PENDING: fetch failed; the next run resumes it. S7773 in examples/resource/index.js later ended refused (superseded by 04b214a1b2 (file changed since it was queued)).
- **09:52** S2871 in test/app.router.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **09:56** [S8786 in orchestrator/src/research/stage0-runner.ts: retired, not run again (resolved upstream: no longer open in SonarQube). PR #23 closed (superseded), branch kept.](https://github.com/duongnq2798/timber-nightshift-target/pull/23)
- **09:57** S2871 in test/app.router.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:00** S2871 in test/app.router.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:05** S2871 in test/app.router.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:07** [S2871 in test/app.router.js: retired, not run again (superseded by 4d1e69f7b2 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwiizAHrD9iMXwlm&open=AaKWEwiizAHrD9iMXwlm)
- **10:07** [S7773 in examples/params/index.js: retired, not run again (superseded by 3707b4c80e (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwm-zAHrD9iMXwmM&open=AaKWEwm-zAHrD9iMXwmM)
- **10:07** [S7773 in examples/resource/index.js: retired, not run again (superseded by 04b214a1b2 (file changed since it was queued)). PR #6 closed (superseded), branch kept.](https://github.com/duongnq2798/express-nightshift-target/pull/6)
- **10:07** 3 duplicate PRs closed (superseded). Cause: key included the file blob; fixed in P12b.
- **10:07** [S7773 in examples/resource/index.js: retired, not run again (superseded by 125baf5cf1 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwmlzAHrD9iMXwmK&open=AaKWEwmlzAHrD9iMXwmK)
- **10:08** S2871 in test/app.router.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:11** S7773 in examples/params/index.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:13** S7773 in examples/resource/index.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:16** [S7773 in examples/resource/index.js: retired, not run again (resolved upstream: no longer open in SonarQube).](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwmlzAHrD9iMXwmK&open=AaKWEwmlzAHrD9iMXwmK)
- **10:19** S7773 in lib/utils.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:22** S7773 in test/app.param.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:28** S7773 in test/res.status.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:34** S9383 in examples/search/index.js: Tirion asked for something it may not do unattended. We refused; nobody was woken up.
- **10:44** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (behavior gate failed: cd orchestrator && npm run lint && npm test). Attempt refused; the issue was merged later in #20.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- **10:44** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (Tirion ended with ok (exit 0) and left no change.). Attempt refused; the issue was merged later in #20.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- **10:55** [S8786 in orchestrator/src/vlm-critic.ts: Attempt failed before the PR (behavior gate failed: cd orchestrator && npm run lint && npm test). We fixed it and merged.](https://github.com/duongnq2798/timber-nightshift-target/pull/36)
- **11:48** [S3403 in scripts/generate-kvc-roof-sculpts.mjs: retired, not run again (superseded by 09d00fa978 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-faJ7EgO8WESue-&open=AaKNU-faJ7EgO8WESue-)
- **11:48** [S5145 in scripts/generate-kvc-roof-sculpts.mjs: retired, not run again (superseded by cc8d9ec8ef (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-faJ7EgO8WESue_&open=AaKNU-faJ7EgO8WESue_)

## What we refused to touch

We left 69 issues alone.

- [b7233032bd · S8543 in .github/workflows/npm-publish.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwoVzAHrD9iMXwmS&open=AaKWEwoVzAHrD9iMXwmS)
- [89c4859c34 · S8543 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwnBzAHrD9iMXwmO&open=AaKWEwnBzAHrD9iMXwmO)
- [727288677d · S8234 in .github/workflows/scorecard.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwnjzAHrD9iMXwmQ&open=AaKWEwnjzAHrD9iMXwmQ)
- [487e185336 · S8543 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwnBzAHrD9iMXwmP&open=AaKWEwnBzAHrD9iMXwmP)
- [ea52a4bee2 · S8543 in .github/workflows/legacy.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwn9zAHrD9iMXwmR&open=AaKWEwn9zAHrD9iMXwmR)
- [f3c979d158 · S8786 in examples/markdown/index.js — needs a human: The flagged regex /\{([^}]+)\}/g is only super-linear on input with many unclosed '{', and the listed checks (lint and npm test) would not verify that a rewritten pattern still substit…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwmkzAHrD9iMXwmI&open=AaKWEwmkzAHrD9iMXwmI)
- [b51aabdab2 · S8786 in examples/view-constructor/index.js — Triage skipped it: The regex /\{([^}]+)\}/g has no ambiguous backtracking: the negated class [^}] cannot overlap the closing brace, so matching is linear, making this a likely false positive in a sma…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwmJzAHrD9iMXwmF&open=AaKWEwmJzAHrD9iMXwmF)
- [4684ed10a7 · S5332 in test/req.get.js — Triage skipped it: False positive: the http://foobar.com URL is a dummy Referer value in a unit test, not a real insecure connection, so no change is needed.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjJzAHrD9iMXwlt&open=AaKWEwjJzAHrD9iMXwlt)
- [4f8f1aac7f · S5332 in test/req.get.js — Triage skipped it: The http:// URL is a dummy test value in a unit test that checks the Referer header is echoed back, not a real insecure connection, so this is a false positive not worth changing.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjJzAHrD9iMXwlu&open=AaKWEwjJzAHrD9iMXwlu)
- [1ae95e68a6 · S1313 in test/req.host.js — Triage skipped it: This is a false positive: the hardcoded 10.0.0.1 is a test fixture in test/req.host.js that sets the "trust proxy" address to check that X-Forwarded-Host is ignored from an untrust…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwfPzAHrD9iMXwlK&open=AaKWEwfPzAHrD9iMXwlK)
- [77ea29bf15 · S1313 in test/req.hostname.js — Triage skipped it: The hardcoded 10.0.0.1 is test fixture data in test/req.hostname.js, set as the 'trust proxy' value to check that X-Forwarded-Host is ignored for an untrusted socket address, so th…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjNzAHrD9iMXwlx&open=AaKWEwjNzAHrD9iMXwlx)
- [b3a7248b60 · S1313 in test/req.ip.js — Triage skipped it: S1313 flags a hardcoded IP, but 10.0.0.4 is only test input for X-Forwarded-For in a unit test of trust-proxy behavior, so it is a false positive and not worth a change.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwguzAHrD9iMXwlN&open=AaKWEwguzAHrD9iMXwlN)
- [2ebe7a8ff6 · S1313 in test/req.ip.js — Triage skipped it: S1313 flags the hardcoded IP 10.0.0.3 in test/req.ip.js, which is intentional test fixture data for trust-proxy behavior, so it is a false positive and not worth a change.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwguzAHrD9iMXwlO&open=AaKWEwguzAHrD9iMXwlO)
- [4ace305f68 · S1313 in test/req.ip.js — Triage skipped it: S1313 is a false positive here: the hardcoded ::ffff:127.0.0.1 and 127.0.0.1 are the expected loopback addresses for a test assertion in test/req.ip.js, not a configurable or secur…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwguzAHrD9iMXwlP&open=AaKWEwguzAHrD9iMXwlP)
- [eb752b33b7 · S1313 in test/req.protocol.js — Triage skipped it: S1313 is a false positive here: line 54 is a unit test that deliberately sets 10.0.0.1 as a trusted-proxy address the request socket does not match, so the test is checking that X-…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwilzAHrD9iMXwlp&open=AaKWEwilzAHrD9iMXwlp)
- [61ed5e23c4 · S5332 in test/res.location.js — Triage skipped it: The http:// URL is an intentional test fixture in test/res.location.js that checks Location header passthrough, so this is a false positive and changing it would break the test's e…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwly&open=AaKWEwjQzAHrD9iMXwly)
- [8a1bca88d8 · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the http:// URL is a literal test fixture in test/res.location.js that checks res.location() returns the given URL unchanged, not a real insecure connecti…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwlz&open=AaKWEwjQzAHrD9iMXwlz)
- [e403e6783c · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the http:// URL is a test fixture in test/res.location.js that checks res.location preserves trailing slashes, not a real insecure connection, so changing…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl0&open=AaKWEwjQzAHrD9iMXwl0)
- [2edfca1808 · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the http:// URLs are test fixtures in test/res.location.js that check res.location preserves the exact URL, so switching them to https would alter what th…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl1&open=AaKWEwjQzAHrD9iMXwl1)
- [7835c3aa51 · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the http:// URL is test input in test/res.location.js that checks res.location() accepts a URL instance and emits the same string back, so switching it to…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl2&open=AaKWEwjQzAHrD9iMXwl2)
- [796a9d2969 · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the http:// URL is intentional test fixture data in a unit test checking that res.location accepts a URL instance, not a production endpoint, so changing …](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl3&open=AaKWEwjQzAHrD9iMXwl3)
- [ed7fdf6b4d · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the flagged http:// URL is intentional test input in test/res.location.js for checking redirect allow-list bypasses, not a real insecure network request.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl4&open=AaKWEwjQzAHrD9iMXwl4)
- [abb3c97fe6 · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the http:// URL at test/res.location.js:199 is a deliberate test fixture for redirect allow-list bypass behavior, not a real insecure connection, so chang…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl5&open=AaKWEwjQzAHrD9iMXwl5)
- [0de69193ac · S5332 in test/res.location.js — Triage skipped it: False positive: the "HTTP://" string is test input for a case-insensitivity check in Express's res.location redirect tests, not a real insecure endpoint, so changing it to https wo…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl6&open=AaKWEwjQzAHrD9iMXwl6)
- [3a513ed7e4 · S5332 in test/res.location.js — Triage skipped it: False positive: the http:// URL at test/res.location.js:210 is intentional test input for the "should not be case sensitive" redirect test, so switching it to https would break wha…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl7&open=AaKWEwjQzAHrD9iMXwl7)
- [7be9811d48 · S5332 in test/res.location.js — Triage skipped it: This is a false positive: the http:// URL is test input for an Express res.location redirect test about backslash and header-splitting handling, not a real insecure endpoint, and c…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl8&open=AaKWEwjQzAHrD9iMXwl8)
- [3f82be435f · S5332 in test/res.location.js — Triage skipped it: This is a false positive: line 254 is test input data for an open-redirect and header-splitting test, not a real http connection, and switching it to https would change what the te…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl9&open=AaKWEwjQzAHrD9iMXwl9)
- [61eabaa582 · S5332 in test/res.location.js — Triage skipped it: S5332 flags an http:// URL that is only a string fixture in a unit test (test/res.location.js:275) and is not a real insecure connection; the test deliberately checks how http URLs…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl-&open=AaKWEwjQzAHrD9iMXwl-)
- [b807ae4942 · S5332 in test/res.location.js — Triage skipped it: This is a false positive: line 276 is an http:// URL used as test input in res.location.js to check redirect encoding and bad-host handling, not a real insecure endpoint, and chang…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwjQzAHrD9iMXwl_&open=AaKWEwjQzAHrD9iMXwl_)
- [c8ef32dd2c · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is a test fixture in test/res.redirect.js that checks res.redirect passes the URL through unchanged (the test asserts the Location header …](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlQ&open=AaKWEwhVzAHrD9iMXwlQ)
- [672115c62f · S6671 in test/app.route.js — Triage skipped it: The rule fires on an intentional test: `Promise.reject()` with no value is the point of "should pass rejected promise without value", and the expected output 'caught: Rejected prom…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwgszAHrD9iMXwlL&open=AaKWEwgszAHrD9iMXwlL)
- [b60d85ad74 · S6671 in test/app.route.js — Triage skipped it: The rejection at test/app.route.js:160 is intentional: the test "should pass rejected promise without value" exists to check that Express handles a promise rejected with no reason,…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwgszAHrD9iMXwlM&open=AaKWEwgszAHrD9iMXwlM)
- [5ab62faf60, a44f6af1b1 · S8786 in orchestrator/src/research/wikimedia.ts — needs a human: The flagged regex /<[^>]+>/g is quadratic only on malformed input with many unclosed "<", and every rewrite (for example /<[^<>]*>/) changes which substrings get stripped, such as "<a<…](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dLJ7EgO8WESueV&open=AaKNU-dLJ7EgO8WESueV)
- [db94e45834, 3c641ee1d6 · S5332 in test/res.redirect.js — Triage skipped it: The flagged http:// URL is test fixture data in test/res.redirect.js, which checks that res.redirect passes the given status and Location through unchanged; it is not a production …](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlS&open=AaKWEwhVzAHrD9iMXwlS)
- [b68f3b427f, 1059052f7a · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is test fixture data asserting that res.redirect echoes the given Location header, not a real insecure network request, so changing it add…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlT&open=AaKWEwhVzAHrD9iMXwlT)
- [c7b14093b4, 4d889a3ea4 · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is a literal redirect target in a unit test fixture, not a real insecure connection, and the file's other redirect tests use the same stri…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlU&open=AaKWEwhVzAHrD9iMXwlU)
- [60411811d2, 9644303838 · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is a fixture string in a unit test that checks res.redirect passes the Location through unchanged, and no real connection is made, so chan…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlV&open=AaKWEwhVzAHrD9iMXwlV)
- [81a8907f27, fa3eab3961 · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is test input for res.redirect in express's test suite, and changing it to https would alter the redirect behavior and expected strings th…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlW&open=AaKWEwhVzAHrD9iMXwlW)
- [03395fe72e, 39a76c58ca · S5332 in test/res.redirect.js — Triage skipped it: This is a test fixture: the http://google.com literal is the input to res.redirect() and is asserted verbatim in the Location and body expectations, so there is no real insecure tr…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlX&open=AaKWEwhVzAHrD9iMXwlX)
- [53130ea7ac, 8dd589fad5 · S5332 in test/res.redirect.js — Triage skipped it: S5332 flags the plain http URL 'http://google.com' in a test fixture (test/res.redirect.js:135) that intentionally checks the redirect status and Location header, so it is a false …](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlY&open=AaKWEwhVzAHrD9iMXwlY)
- [0f904feccd, 6a2b9f7d84 · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is a fixture string in a unit test that checks res.redirect sets the Location header and body for a given URL, not a real insecure connect…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlZ&open=AaKWEwhVzAHrD9iMXwlZ)
- [f7dd60e032, 76602f7ebf · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is a test fixture that checks how res.redirect handles a plain http target, and changing it would alter the behavior under test.](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwla&open=AaKWEwhVzAHrD9iMXwla)
- [799a4e5bc3, 0b8f6960f1 · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http://google.com literal is test input for res.redirect(), and the test asserts that exact Location header and body, so the URL is intentional and no…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlb&open=AaKWEwhVzAHrD9iMXwlb)
- [82dc6e2394, dd262a00fd · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is a test fixture in express's res.redirect tests, which intentionally checks that the URL is passed through unchanged, so it is not produ…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlc&open=AaKWEwhVzAHrD9iMXwlc)
- [df8461f684, c8b28ede31 · S5332 in test/res.redirect.js — Triage skipped it: The flagged http:// URL is a test fixture in test/res.redirect.js that deliberately checks how res.redirect sets the Location header for a plain http target, so this is an intentio…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwld&open=AaKWEwhVzAHrD9iMXwld)
- [956f1009e1, 77fb395086 · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http:// URL is a dummy redirect target inside a unit test for res.redirect, not a production endpoint, so changing it to https would not improve secur…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwle&open=AaKWEwhVzAHrD9iMXwle)
- [8c666c15d6, 46f91566e2 · S5332 in test/res.redirect.js — Triage skipped it: This is a false positive: the http://google.com literal is test input for res.redirect in a unit test, not production traffic, and the test asserts that exact Location header, so c…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwhVzAHrD9iMXwlf&open=AaKWEwhVzAHrD9iMXwlf)
- [bb17bfd577, 438c19df71, d06780bab9 · S6671 in test/app.router.js — Triage skipped it: The flagged `Promise.reject()` at test/app.router.js:990 is deliberate: the test "should pass rejected promise without value" exists to verify Express handles a rejection with no r…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwiizAHrD9iMXwln&open=AaKWEwiizAHrD9iMXwln)
- [5f6e912375, 8bb330fa21, 53fda2cf2c · S6671 in test/app.router.js — Triage skipped it: The rule flags Promise.reject() with no reason, but that is the point of this test: it checks that Express handles a rejected promise without a value (the expected message is 'Reje…](https://sonarcloud.io/project/issues?id=duongnq2798_express-nightshift-target&issues=AaKWEwiizAHrD9iMXwlo&open=AaKWEwiizAHrD9iMXwlo)
- [09d00fa978, 493cb3eadb, 9ef80c36e9 · S3403 in scripts/generate-kvc-roof-sculpts.mjs — Triage skipped it: The flagged filter at line 538 is a valid check: parseArgs sets options.only from a CLI argument and rejects any id not in ASSETS (lines 523-528), so asset.id === options.only can …](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-faJ7EgO8WESue-&open=AaKNU-faJ7EgO8WESue-)
- [0579427f24 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufF&open=AaKNU-fcJ7EgO8WESufF)
- [1d1afdbef0 · S2871 in model-builder/src/hypergraph.ts — needs a human: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bGJ7EgO8WESueD&open=AaKNU-bGJ7EgO8WESueD)
- [46fa62741b, 305e896ca4 · S4036 in orchestrator/src/executors.ts — needs a human: rules: S4036 (PATH) outside test/ and scripts/](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dsJ7EgO8WESuel&open=AaKNU-dsJ7EgO8WESuel)
- [4bab417fb1, 0e4b726ae5, 3b6923f5d3 · S4036 in src/verify.ts — needs a human: rules: S4036 (PATH) outside test/ and scripts/](https://sonarcloud.io/project/issues?id=duongnq2798_proofshift&issues=AaKNsjZ7Pz3OZibHMZBy&open=AaKNsjZ7Pz3OZibHMZBy)
- [3d1bc0eb11 · S2871 in model-builder/src/check.ts — needs a human: rules: next to a refused path (model-builder/src/check.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ciJ7EgO8WESueG&open=AaKNU-ciJ7EgO8WESueG)
- [5251eeea6b · S8707 in scripts/gpu/neural-depth-relief.py — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fQJ7EgO8WESue6&open=AaKNU-fQJ7EgO8WESue6)
- [626257bd08 · S8707 in scripts/gpu/neural-depth-relief.py — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fQJ7EgO8WESue5&open=AaKNU-fQJ7EgO8WESue5)
- [7954c9e5d6 · S8786 in orchestrator/src/detail/research-loop.ts — resolved upstream: no longer open in SonarQube](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-diJ7EgO8WESuei&open=AaKNU-diJ7EgO8WESuei)
- [4719195f3e, 7af6e86f1a · S5443 in scripts/build-og-card.mjs — needs a human: rules: CRITICAL vulnerability needs a human](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fUJ7EgO8WESue7&open=AaKNU-fUJ7EgO8WESue7)
- [8ecb6a4039 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufC&open=AaKNU-fcJ7EgO8WESufC)
- [922677f47f · S5145 in model-builder/src/vlm-diff.ts — needs a human: rules: next to a refused path (model-builder/src/vlm-diff.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ckJ7EgO8WESueI&open=AaKNU-ckJ7EgO8WESueI)
- [9b30ea8954 · S8543 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufH&open=AaKNU-fcJ7EgO8WESufH)
- [a5f89d2bdc · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufG&open=AaKNU-fcJ7EgO8WESufG)
- [beada629b8 · S2871 in model-builder/src/hypergraph.ts — needs a human: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bHJ7EgO8WESueF&open=AaKNU-bHJ7EgO8WESueF)
- [c147b56ad5 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufB&open=AaKNU-fcJ7EgO8WESufB)
- [d7803a0645 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufE&open=AaKNU-fcJ7EgO8WESufE)
- [dd9842d99d · S2871 in model-builder/src/hypergraph.ts — needs a human: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bHJ7EgO8WESueE&open=AaKNU-bHJ7EgO8WESueE)
- [df7718b9e2 · S8786 in model-builder/src/vlm-diff.ts — needs a human: rules: next to a refused path (model-builder/src/vlm-diff.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ckJ7EgO8WESueH&open=AaKNU-ckJ7EgO8WESueH)
- [e2f0785bcd · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufD&open=AaKNU-fcJ7EgO8WESufD)

## Receipt

| What | Value |
| --- | --- |
| Crew runs | 8 runs |
| Run 1 | 05:23 → 05:25 (1m35s), ended by max-issues |
| Run 2 | 05:31 → 05:38 (6m23s), ended by max-issues |
| Run 3 | 05:42 → 05:52 (10m00s), ended by max-issues |
| Run 4 | 06:31 → 06:34 (3m01s), ended by max-issues |
| Run 5 | 07:50 → 08:03 (13m20s), ended by max-issues |
| Run 6 | 08:17 → 09:24 (1h06m), ended by budget |
| Run 7 | 09:35 → 16:05 (6h30m), ended by deadline |
| Run 8 | 21:49 → 21:52 (2m49s), ended by max-issues |
| Shift (sum of the crew runs, idle included) | 8h13m |
| Idle (backlog empty, waiting for the next scout) | 3h50m |
| Working time (crew runs, idle excluded) | 4h22m |
| First event to last event (includes idle time between runs) | 16h28m |
| Down after a crash | 0s |
| Waiting on SonarQube (wall clock: at least one PR waiting) | 2h09m |
| Waiting on SonarQube, summed over PRs | 5h27m |
| Working vs waiting (time we were up) | 51% working, 49% waiting |
| Tirion runs | 113 |
| Triage | model |
| Omega triage calls | 109 |
| Omega (triage) | $0.41 · 281892 tokens |
| Tirion | $4.34 known + 40 runs of unknown cost (no result file) · tokens unknown (Tirion reports USD only) |
| Runs with unknown cost | 40 (Tirion left no result file; the budget counted $0.25 for each) |
| Total spend | $4.75 + unknown |
