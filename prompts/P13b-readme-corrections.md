# P13b — README corrections and the real plug-test evidence

Follow `AGENTS.md`. Edit only `README.md`. Every number must come from a file in this repo or from the operator-checked facts below.

## Corrections (operator-checked)

1. **Timber reliability rating.** SonarQube's `reliability_rating` 4.0 is **D** (1 = A … 5 = E). The "E" in the P13 prompt was the operator's mistake. The Timber rating is D before and D after (other bugs remain). Add the row `reliability rating | D | D | unchanged` to the Timber table, and delete both sentences that call the rating "unsettled" (in the Timber caveats and in Limits).
2. **P12d commit hash.** It is `a548bfe`, not `a548fbd`. Fix it in the "What went wrong" table.
3. **Independent check of Timber.** Besides `7ed6dc8`, the operator ran the same fresh-clone check on `08393a4` (after 8 merged PRs): every `verify_cpu` command passed with the same numbers (73, 595, 32, 124 tests; chua-mot-cot at its baseline of 8 defects; khue-van-cac 0).
4. **More Timber PRs since P13.** The three real plug-tests merged PRs #10–#13 on the Timber target (all `typescript:S8786`). The operator compared old and new behavior for each regex PR: #10 (`slugify`, 1.5 million random inputs, 0 differences), #11 and #12 (400,000 random inputs each, 0 differences), #13 (the capture is trimmed on the next line, same as #7). Update the Timber PR count and list (#2–#13, 12 PRs: 5 × S2871, 7 × S8786). Keep the before → after table as it is (analysis of `08393a4`) and say the later PRs are not in it; do not invent newer numbers.

## The real plug-test (replace the "fixture-mode only" text)

Read `runs/2026-12-20/plug-test-163642.md`, `plug-test-164540.md` and `plug-test-165620.md`. Write a short table, one row per run: where the crew was killed (`TIRION_RUNNING`, `SONAR_PENDING`, `LOCAL_VERIFIED`), the reconcile decision after the restart for the issue in flight (`resumeTirion: no trailer commit, clean worktree`; `pollGate: PR #11 still open`; `openPr: no remote branch and no PR`), the PR that merged (#10, #11, #13), and the verdict.

Be exact about the verdicts: the first two say **FAIL** on "No duplicate work" and the third says **PASS** on all four checks. Explain the FAILs: the verdict counted GitHub's squash-merge commit on `main` (it copies the `ProofShift-Key` trailer) as a second attempt (fixed in P12i), and then counted the same squash commit twice, once from the rebased branch's history (fixed in P12j). In both runs the behavior was right: one branch and one PR per key, no repeated Tirion call. The verdicts were wrong, not the crew. Link the three files and the fix prompts.

Then update Limits: we now have real kill-and-resume records for three states. Say what is still untested for real (for example a kill at `GATE_PASSED` or `PR_OPEN`). Add P12h (the plug-test could not pass `--triage`), P12i, P12j and P12k (a setup killed by the plug-test's own shutdown was counted as a refusal: `b38cc46019`) to the "What went wrong" table, with their commits from `git log`; only list a fix commit that exists.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit `README.md` only, with `docs: README corrections and the real plug-test evidence (P13b)`. Do not push.
