# Night-shift handover · 2026-12-21

**3 crew runs, 17m58s of work · 4 PRs merged · 4 Sonar issues closed · 18 refused · 35 still open · no crashes · $0.28 + unknown**

## Needs you

- [S2871 in model-builder/src/hypergraph.ts: needs a human decision: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bGJ7EgO8WESueD&open=AaKNU-bGJ7EgO8WESueD)
- [S4036 in orchestrator/src/executors.ts: needs a human decision: PATH handling in executors.ts](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dsJ7EgO8WESuel&open=AaKNU-dsJ7EgO8WESuel)
- [S2871 in model-builder/src/check.ts: needs a human decision: rules: next to a refused path (model-builder/src/check.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ciJ7EgO8WESueG&open=AaKNU-ciJ7EgO8WESueG)

6 more items below; we kept this list to 3.

## What shipped

We merged 4 PRs.

| PR | Rule | File | Δ cognitive complexity | Sonar PR gate | Behavior gate | Tirion attempts | Cost | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [#14](https://github.com/duongnq2798/timber-nightshift-target/pull/14) | S8786 | orchestrator/src/research/pipeline.ts | 61 → 61 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#15](https://github.com/duongnq2798/timber-nightshift-target/pull/15) | S8786 | orchestrator/src/research/pipeline.ts | 61 → 61 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.04 | fixed |
| [#16](https://github.com/duongnq2798/timber-nightshift-target/pull/16) | S2871 | orchestrator/src/vlm-views.ts | 75 → 75 (0) | passed | pass, no-regression 9 → 9 defects | 1 | $0.10 | fixed |
| [#17](https://github.com/duongnq2798/timber-nightshift-target/pull/17) | S8786 | src/lib/facts.ts | 6 → 12 (+6) | passed | pass, no-regression 9 → 9 defects | 1 | $0.08 | fixed |

12 PRs merged on earlier days are in those days' reports.

Δ is the file's cognitive complexity in the PR analysis minus its value on the base branch. Unknown means Sonar gave us no number.

## Before → after

### timber

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 68957 | 68957 | 0 |
| bugs | 7 | 6 | -1 |
| vulnerabilities | 17 | 17 | 0 |
| code_smells | 32 | 30 | -2 |
| cognitive_complexity | 6401 | 6401 | 0 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | D | unchanged |
| security_rating | D | D | unchanged |

After is Sonar's latest analysis of the base branch when the shift ended. Merges Sonar had not analysed yet are not in it.

## What broke, and what we did about it

- **05:23** operator note, written 2026-12-21T05:26:42+07:00: Operator error: this run was started from a shell without ~/.local/bin on PATH, so tirion was not found. b38cc46019 and 079306f9a3 were refused for that, not for anything in the issue; they will be requeued. The $1.00 of estimated unknown cost was never spent. P12l adds a Tirion preflight.
- **05:24** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). Final outcome: refused.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)
- **05:25** [S8786 in orchestrator/src/research/pipeline.ts: Attempt failed before the PR (Tirion ended with attempt_failed (exit 1) and left no change.). Final outcome: refused.](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)
- **05:31** [S8786 in orchestrator/src/research/pipeline.ts: an operator requeued it after we refused it (reason: refused because tirion was not on PATH (operator error, 05:23); retriage to exercise model triage (retriage)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)
- **05:42** [S8786 in orchestrator/src/research/pipeline.ts: retired, not run again (superseded by 0484579cb4 (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueM&open=AaKNU-dCJ7EgO8WESueM)
- **05:42** [S8786 in orchestrator/src/research/pipeline.ts: retired, not run again (superseded by 800d4ae7ac (file changed since it was queued)).](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dCJ7EgO8WESueN&open=AaKNU-dCJ7EgO8WESueN)

## What we refused to touch

We left 18 issues alone.

- [0579427f24 · S6505 in .github/workflows/ci.yml — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fcJ7EgO8WESufF&open=AaKNU-fcJ7EgO8WESufF)
- [1d1afdbef0 · S2871 in model-builder/src/hypergraph.ts — needs a human: rules: next to a refused path (model-builder/src/hypergraph.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-bGJ7EgO8WESueD&open=AaKNU-bGJ7EgO8WESueD)
- [46fa62741b, 305e896ca4 · S4036 in orchestrator/src/executors.ts — needs a human: rules: S4036 (PATH) outside test/ and scripts/](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-dsJ7EgO8WESuel&open=AaKNU-dsJ7EgO8WESuel)
- [3d1bc0eb11 · S2871 in model-builder/src/check.ts — needs a human: rules: next to a refused path (model-builder/src/check.ts)](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-ciJ7EgO8WESueG&open=AaKNU-ciJ7EgO8WESueG)
- [5251eeea6b · S8707 in scripts/gpu/neural-depth-relief.py — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fQJ7EgO8WESue6&open=AaKNU-fQJ7EgO8WESue6)
- [626257bd08 · S8707 in scripts/gpu/neural-depth-relief.py — the file matches refuse_paths in the config](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fQJ7EgO8WESue5&open=AaKNU-fQJ7EgO8WESue5)
- [7954c9e5d6 · S8786 in orchestrator/src/detail/research-loop.ts — resolved upstream: no longer open in SonarQube](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-diJ7EgO8WESuei&open=AaKNU-diJ7EgO8WESuei)
- [7af6e86f1a · S5443 in scripts/build-og-card.mjs — needs a human: rules: CRITICAL vulnerability needs a human](https://sonarcloud.io/project/issues?id=duongnq2798_timber-nightshift-target&issues=AaKNU-fUJ7EgO8WESue7&open=AaKNU-fUJ7EgO8WESue7)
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
| Crew runs | 3 runs |
| Run 1 | 05:23 → 05:25 (1m35s), ended by max-issues |
| Run 2 | 05:31 → 05:38 (6m23s), ended by max-issues |
| Run 3 | 05:42 → 05:52 (10m00s), ended by max-issues |
| Working time (sum of the crew runs) | 17m58s |
| First event to last event (includes idle time between runs) | 28m35s |
| Down after a crash | 0s |
| Waiting on SonarQube | 3m33s |
| Working vs waiting (time we were up) | 80% working, 20% waiting |
| Tirion runs | 8 |
| Triage | model |
| Omega triage calls | 7 |
| Omega (triage) | $0.03 · 20564 tokens |
| Tirion | $0.25 known + 4 runs of unknown cost (no result file) · tokens unknown (Tirion reports USD only) |
| Runs with unknown cost | 4 (Tirion left no result file; the budget counted $0.25 for each) |
| Total spend | $0.28 + unknown |
