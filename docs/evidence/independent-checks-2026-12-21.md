# Independent checks after the 2026-12-21 run

The operator (with Claude Code as assistant) ran these checks after the 6.5-hour run ended at 16:05. They are outside the crew: nothing here was run by the crew or by Tirion.

## 1. Fresh-clone verify of every target's `main`

Each repo was cloned fresh into `~/nightshift/verify21/`, and the exact `verify_cpu` commands from `proofshift.yml` were run on it.

| Target | Commit | Result |
| --- | --- | --- |
| Express | `a4ca1fc8` | `npm run lint` clean; `npm test` 1261 passing |
| Timber | `97ff123` | Root lint, typecheck and tests (505) pass. model-builder 73, orchestrator 595, source-scraper 32, texture-pipeline 124: lint and tests pass. Silhouette gate `chua-mot-cot`: 8 defects, the same as the baseline of 8 (no-regression mode). `khue-van-cac`: 0 defects, pass. |
| ProofShift | `2db3b70` | Lint and typecheck clean. The first `npm test` had 741 of 742 passing, and 1 test timed out. |

**About the ProofShift timeout:**
- The test was `test/crew-wiring.test.ts` › "rules triage plans and records mode=rules on every triage event". It took 5045 ms against the 5000 ms limit.
- At that moment the machine was also running a Tirion build and the Timber installs; the load average was about 3.
- Run on its own three times, the test passed in 442, 511 and 496 ms.
- The full suite, run again on the same clone, passed 742 of 742.
- We read this as a test that is sensitive to machine load. We did not find a bug.

## 2. Differential fuzz of every regex change merged into Timber on 2026-12-21

- **What was compared:** the 25 S8786 PRs (#14–#43). For each, the old code was checked against the code now on `main`, on the same seeded random inputs. The inputs include tricky characters: `\u00a0`, `\r`, `\u2028`, tabs and empty values.
- **Chains of PRs on the same code** were compared end to end, from the first old version to the last:
  - `parseExistingSourceBlocks`: #14, #19, #20, #26
  - router `slugify`: #21, #27
- **Output:** [`regex-fuzz-2026-12-21-result.txt`](regex-fuzz-2026-12-21-result.txt).
- **Script.** The script is no longer on `main`, because it has to contain the old regexes in order to compare them with the new ones. Committed in `ad47106`, it added 28 SonarQube issues to ProofShift's `main` and turned its quality gate red: 26 `S8786`, plus two in the script's own comparison helpers. It can still be read and run from that commit: [`regex-fuzz-2026-12-21.mjs` at `ad47106`](https://github.com/duongnq2798/proofshift/blob/ad47106/docs/evidence/regex-fuzz-2026-12-21.mjs).

**Result:** 28 checks and 18,400,000 cases in total. 26 checks had 0 mismatches. Two checks differ, and in both cases the difference is an edge case:

- **#24 `readMonumentNames`** (`(.+)` became `(\S.*)`).
  - It differs only when a blank `vi:` or `en:` line is the last line that could match.
  - The old code returned an empty name `""`. The new code returns no name, so the CLI stops with "No monument names… pass --name-en" instead of carrying on with an empty name.
  - A bug from before the PR is unchanged: `\s*` after `vi:` can run on into the next line.
- **#41 `loadEnvFile`**.
  - It differs only on `.env` values that contain a lone `\r`, `\u2028` or `\u2029`.
  - The old regex skipped such a line, because `.` does not match those characters. The new code loads it.

The same script also ran the old and new parsers on all 7 real YAML files in the Timber repo (21 source blocks): 0 differences.

## 3. SonarQube on each `main`

| Project | Gate on `main` |
| --- | --- |
| ProofShift | OK |
| Timber | OK |
| Express | **ERROR** since the analysis at 03:33:59Z (10:33 VN) |

**Why the Express gate is red:**
- The failing condition is `new_duplicated_lines_density` = 12.0, against a limit of 3. That is 3 duplicated lines out of 25 lines of new code.
- The 3 lines are the `localeCompare` comparators that the S2871 PRs added to `test/app.router.js`, at lines 308, 324 and 388.
- They sit inside test blocks that upstream Express had already duplicated, between 2014 and 2024, so Sonar counts them as new duplicated lines.

**Why the PR gates did not catch it:**
- SonarCloud does not apply duplication conditions while new code is under 20 lines.
- Each PR changed 1 or 2 lines, so every PR gate passed.
- On `main`, new code went from 19 to 21 lines when PR #22 merged, and from then on the condition applied.
- We did not change the gate. This is a real limit of checking one PR at a time. Since P12v, the morning report shows each target's base branch gate and flags a red one under "Needs you".

## 4. Open crew PRs

None on the three repos. The only open PRs are not the crew's:
- Timber #1, an old spike.
- Express #1 and #2, opened by Dependabot.
