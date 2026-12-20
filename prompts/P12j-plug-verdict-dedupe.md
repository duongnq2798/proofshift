# P12j — P12i did not work on the real repo: the same squash commit is read twice

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened

The second real plug-test (`runs/2026-12-20/plug-test-164540.md`, killed at `SONAR_PENDING`) behaved correctly: reconcile said `pollGate: PR #11 still open`, the same PR merged, nothing was opened twice. The verdict still says **FAIL** on "No duplicate work", for example `458b60f276/attempt 1: 2 commits (47a1bea6, 9e1162d6)`, even with the P12i fix.

The cause, in `src/plug-probe.ts` `takeSnapshot`: `trailerCommits` runs `git log --no-merges --branches=proofshift/* --remotes=origin/proofshift/*`. Every `proofshift/*` branch that was rebased onto `main` has `main`'s history as ancestors, so this log also returns the **squash-merge commits of earlier PRs**, with `onBase` unset. `baseCommits` returns the same commits again from `origin/main` with `onBase: true`. The snapshot holds both copies. `isSquashMergeOfKeyPr` drops the `onBase: true` copy, the `onBase`-less copy of the same sha stays, and the group has two distinct shas.

## Fix

1. In `takeSnapshot`, merge the commit lists by sha: one entry per sha, and `onBase: true` if any source saw it on the base branch.
2. Better still, `trailerCommits` should not list commits that are reachable from `origin/<base>` at all (`git log … --not origin/<base>` or equivalent), and the squash commits come only from `baseCommits`. Do both (1) protects against any other overlap.
3. A test that reproduces the real shape: a key's branch rebased onto a base that contains the squash commit of an earlier key; the earlier key's squash commit appears in both lists; the verdict passes. Keep the P12i tests passing, and keep a real duplicate failing.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(plug-test): one entry per commit sha in the snapshot (P12j)`. Do not commit `runs/`. Do not push.
