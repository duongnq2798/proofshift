# P12b — One live record per Sonar issue, and merge only what was tested on the current main

Follow `AGENTS.md`. The second real run (`runs/2026-12-20/ledger.jsonl`) merged 11 PRs and left `main` healthy. It also showed a **duplicate-work bug**, which you can see in the ledger and on GitHub:

- `274c460de7` and `161465c913` are the **same Sonar issue** (`src/plug-probe.ts:47`, S2871). The first record was queued in run 1. PR #1 then changed `plug-probe.ts`, so the file's blob changed and Scout queued a second record under a new key. Both ran. PR #3 merged first. PR #4 (from the stale base) failed the gate once, was "fixed" again, and merged as a no-op. That cost money for nothing.
- The same pattern left PRs #11, #13 and #14 open (`src/tirion.ts`). #11 duplicates the already merged #12. #13 and #14 target the same issue from different bases.

Our idempotency key `sha1(sonarIssueKey:filePath:baseBlobSha)` is correct for "same change on the same code". It is **not** enough to stop two live attempts on one Sonar issue. Fix that, and close the gap that let a PR built on an old base be merged without re-verifying it on the current `main`.

## 1. Invariant: at most one unfinished record per `sonarIssueKey`

- **Scout.** When an open Sonar issue maps to a new key while another unfinished record has the same `sonarIssueKey`, keep the newest one (current base) and **retire** the older one. Retiring means: state `REFUSED`, reason `superseded by <newKey> (file changed since it was queued)`, and a ledger event `kind: "superseded"`. If the old record has an open PR, close it with `gh pr close --comment "<reason> — ProofShift"`. **Do not delete branches.**
- **Before `prepare` runs for a record, and again before `merge`:** check that its Sonar issue is still open. If it is not, retire the record with the reason `resolved upstream: no longer open in SonarQube` and close its open PR the same way.
- Add an `assertOneLivePerIssue(store)` check that Scout calls at the end of every scan. It logs, and fails the unit tests, if the invariant is broken.

## 2. Merge only a PR that was verified on the current `main`

Right before `mergePr`, compare the PR's base (merge-base with `origin/<base_branch>`) with the tip of `origin/<base_branch>`. If `main` has moved:
- Rebase the branch onto the new tip in the worktree.
- On a conflict, abort the rebase, retire the record with `superseded: conflicts with main after <sha>` (close the PR), and let the next Scout pass queue a fresh record.
- On a clean rebase, go back to `LOCAL_VERIFIED` through the existing `GATE_PASSED → LOCAL_VERIFIED` edge (main moved). Re-run `verify_cpu`, force-push with lease, and wait for the Sonar gate **on the new head sha**. Only then merge, with `--match-head-commit` set to the new head. This does **not** count as a Tirion attempt, and Tirion is not called.

## 3. Catch it in the plug-test and the report

- In `src/plug-verdict.ts`, "No duplicate work" must also fail when one `sonarIssueKey` gets more than one PR that is not closed as superseded. Add a test built from the real duplicate pattern above.
- The Morning Report lists superseded records and closed duplicate PRs under "What broke, and what we did about it", for example: "2 duplicate PRs closed (superseded). Cause: key included the file blob; fixed in P12b."

## 4. Clean up the current state (on the next crew start)

On the next real start, after reconcile and Scout, the crew must retire `83598897e4` (PR #11, superseded by merged #12) and whichever of `d54bedba6f` / `1a03b9d338` is older (PRs #13 / #14). It closes those PRs with a comment and keeps their branches. No special code is needed: rules 1 and 2 should do it on their own. Add a test that rebuilds this situation with fakes.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `fix(crew): one live record per Sonar issue, re-verify on moved main before merge (P12b)`. Do not push.

