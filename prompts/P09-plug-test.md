# P09 — `npm run plug-test`: the pull-the-plug test anyone can run

Follow `AGENTS.md`. Read `docs/SPEC.md` sections 5 and 6. Judges will run this themselves on our repo, so it must be one command, readable, and honest.

## Build `scripts/plug-test.ts` (run with `tsx`)

`npm run plug-test -- --config proofshift.yml --target <name> --issues 3 [--at <STATE>] [--seed N]`

1. Start `npm run crew -- --config ... --target ... --max-issues <issues>` as a child process in its own process group, and tail its ledger.
2. When the ledger shows the chosen issue entering `--at` (default: a random state, picked with `--seed`, from `TIRION_RUNNING`, `LOCAL_VERIFIED`, `PR_OPEN`, `SONAR_PENDING`), send **SIGKILL to the whole process group**. No graceful shutdown.
3. Record what existed at the moment of the kill: ledger events, branches `proofshift/*` (local and remote), open PRs for those branches, and commits with a `ProofShift-Key` trailer.
4. Restart the same crew command and wait until `--issues` issues reach a terminal state (MERGED or REFUSED), or 45 minutes pass.
5. Check and print a verdict table:
   - **No duplicate work:** every `ProofShift-Key` has at most one PR, and one branch; no issue that was MERGED or LOCAL_VERIFIED before the kill was sent to Tirion again after the restart (from the ledger, `fix` step events per key).
   - **Resumed, not restarted:** the issue that was in flight resumed from its saved state (the first post-restart event for that key is a reconcile decision, not `QUEUED → WORKTREE_READY`).
   - **Ledger intact:** every line parses (a torn last line is allowed only at the kill point).
6. Write `runs/<date>/plug-test-<time>.md` with the timeline (kill time, restart time, reconcile decisions), the verdict table and PASS/FAIL. Exit 0 only on PASS.

Also add `--fixture` mode for people without API keys: it runs the crew against a **local throwaway git repo** created in a temp dir (a tiny TS package with one deliberate `sort()` issue). It uses a fake Sonar, a fake GitHub (an in-memory PR store) and a fake Tirion script that edits the file after a delay, so the kill can land mid-fix. Say clearly in the report header that fixture mode uses fakes. Its purpose is to show the crash and resume logic itself, not the integrations.

## Tests

`test/plug-test.test.ts`: the verdict logic on hand-made ledgers (clean resume passes; a duplicate PR fails; a repeated Tirion call for a merged key fails; a torn last line at the kill point is allowed).

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`, then `npm run plug-test -- --fixture --issues 2 --at TIRION_RUNNING` and include its verdict in your answer. Commit with `feat(plug-test): one-command pull-the-plug verification (P09)`. Do not push.

