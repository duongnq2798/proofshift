# P12i — The plug-test verdict must not count a squash merge as a second attempt

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened (first real plug-test, Timber, `runs/2026-12-20/plug-test-163642.md`)

The crew was SIGKILLed while `7279b0ef2c` was `TIRION_RUNNING`. After the restart, reconcile decided `resumeTirion: no trailer commit, clean worktree`, the same Tirion session resumed, and the issue merged as PR #10. All other records were `skipped (already done, verified on remote)`. Three checks passed. But **"No duplicate work" failed** for every merged key, for example:

`7279b0ef2c/attempt 1: 2 commits (bc3c3416, 73e0f7d6)`

- `73e0f7d` is Tirion's commit on `proofshift/7279b0ef2c` (parent `08393a4`).
- `bc3c341` is the **squash-merge commit GitHub made on `main`** for PR #10 (same parent, subject ends in `(#10)`). A squash merge copies the PR commit's message, so it carries the same `ProofShift-Key` and `ProofShift-Attempt` trailers.

So the check counted each merge as a duplicate attempt. Nothing was done twice: one PR per key and one remote branch per key. The fixture's fake GitHub never squashes, so the fixture tests never saw this.

## Fix

1. In the verdict, a commit on the base branch whose subject ends in `(#N)`, where `#N` is the merged PR of that key's branch, is the merge of that attempt, not a second attempt. Do not count it.
2. Duplicate work means any of: more than one PR for a key; more than one remote branch for a key; more than one PR for one Sonar issue; more than one non-merge commit with the same key and attempt trailers on the key's branch or on the base branch.
3. Tests from the real case above (two commits with the same trailers, one a squash merge of the key's PR → no duplicate), plus a real duplicate (two non-merge commits for the same key and attempt) that still fails, and two PRs for one key that still fails.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(plug-test): a squash merge is not a second attempt (P12i)`. Do not commit `runs/`. Do not push.
