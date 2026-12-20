# P12d — Start every issue from the current main, and don't spend a Tirion round on a stale-base gate failure

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened (real run on the Timber target, 2026-12-20, `runs/2026-12-20/ledger.jsonl`, key `e93fbd2a91`)

Scout scanned once at 08:26Z, when `main` was `6a1305e`, and every record got `baseSha=6a1305e`. PR #2 merged at 08:28 and PR #3 at 08:34 (PR #3 fixed the bare `.sort()` at line 88 of `orchestrator/src/vlm-views.ts`). At 08:35 `prepare` built the worktree for `e93fbd2a91` (line 186 of the same file) from the record's old `baseSha=6a1305e`, not from the current `main`. So:

1. Tirion's attempt 1 (commit `8506493`, parent `6a1305e`) fixed line 186 correctly. But on that old base, line 88 still had the bare `.sort()`, and SonarQube's PR analysis failed the gate with `new_reliability_rating`.
2. `GATE_FAILED → TIRION_RUNNING`: attempt 2 ($0.06) re-did PR #3's line-88 fix on the stale branch (commit `87e7bd3`).
3. After the gate passed, the pre-merge check saw `main moved to 1db24b07: rebased, verifying again`. The duplicate line-88 change vanished in the rebase, and the final diff was correct.

The result was right, but it cost one Tirion round and two extra gate cycles. On the night run, with 52 queued issues and many of them in the same files, this will happen again and again.

## Fixes

1. **Fresh base in `prepare`.** Before building the worktree for a record in `QUEUED` (first attempt, nothing committed yet), fetch `origin/<base_branch>`. If its tip differs from `record.baseSha`, move the record to the tip first: check that the issue is still open (the existing `stillOpen` / "resolved upstream" path), check that the file still exists at the tip, then build the worktree from the tip and save the new `baseSha` in the record and checkpoint. Log `base moved to <sha> before work started` in the ledger. Do not change the record's key (the key stays the idempotency key for the branch and the trailers; reconcile must still find the branch). Resumed records that already have a commit keep today's behavior.
2. **Stale-base gate failure.** On `SONAR_PENDING → GATE_FAILED`, fetch first. If `main` has moved since the PR's base, do not start a Tirion round: rebase onto the tip (conflict → retire as today), run `verify_cpu` again, force-push, and wait for the gate again. Count a Tirion attempt only when the gate fails on a PR whose base is the current tip. Log `gate failed on a stale base: rebased onto <sha>, checking the gate again`. Bound it: at most 2 such rebases per record, then fall back to today's behavior.
3. **Tests.** Add tests built from the sequence above using fakes (no network): a record queued at `6a1305e` whose `main` moved before `prepare` starts from the new tip and logs it; a gate failure with a moved `main` rebases and re-gates without calling Tirion; a gate failure with an unmoved `main` still calls Tirion as today; the 2-rebase bound; reconcile still finds the branch after a base move.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(workflow): start from the current main; rebase before retrying a stale-base gate failure (P12d)`. Do not push. In your answer, say which files changed and paste the names of the new tests.
