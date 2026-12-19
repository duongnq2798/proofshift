# P07 — Reconcile after a crash (the pull-the-plug core)

Follow `AGENTS.md`. Read `docs/SPEC.md` section 5 (the reconcile table) and the S3 notes in section 0. Use `src/state.ts`, `src/store.ts`, `src/git.ts`, `src/sonar.ts` and `src/tirion.ts`. Do not trust a checkpoint blindly: compare it with reality.

## Build `src/reconcile.ts`

`reconcile(record, deps): Promise<ReconcileDecision>`, where `deps` gives git, gh, sonar and fs functions (injectable), and the decision is one of:

| Saved state | Check reality | Decision |
|---|---|---|
| `QUEUED` | — | `{ action: "start" }` |
| `WORKTREE_READY` | worktree exists and HEAD = baseSha? | `start`, or `recreateWorktree` |
| `TIRION_RUNNING` | a commit on the branch has trailer `ProofShift-Key: <key>`? | `skipToVerify`. If not, and the worktree has uncommitted changes: `resumeTirion` (same session id, Tirion inspects the working tree). If clean: `resumeTirion` too. The session id is ours, so rerunning is always safe. |
| `LOCAL_VERIFIED` | remote branch or open PR for the branch? | `adoptPr { prNumber }` if a PR exists; otherwise `openPr` |
| `LOCAL_VERIFY_FAILED` / `GATE_FAILED` | — | `retryOrRefuse` |
| `PR_OPEN` / `SONAR_PENDING` | PR still open? PR merged? | `pollGate`, `markMerged` if merged, `refuse` with reason "PR closed by someone" if closed |
| `GATE_PASSED` | PR merged? Gate still belongs to the current head sha (`getPullRequestAnalysis`)? | `markMerged`, or `merge`, or `pollGate` if the head moved |
| `MERGED` / `REFUSED` | — | `{ action: "skip", note: "already done, verified on remote" }`. For `MERGED`, really check that the PR is merged. If it is not, return `pollGate` and log a warning. |

Every decision carries a short `note` for the ledger. `reconcileAll(store, deps)` loops over `listUnfinished()` plus the terminal ones (for the "skipped" log lines) and returns the decisions in a stable order.

## Tests (`test/reconcile.test.ts`)

One test per table row, with fake deps. Plus the key scenario: a record saved as `TIRION_RUNNING` whose branch already has a trailer commit must give `skipToVerify` and **must not** call Tirion. A `PR_OPEN` record whose PR already exists must never lead to a second `createPr`. Running `reconcileAll` twice on the same state gives the same decisions (idempotent).

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `feat(reconcile): compare checkpoints with git, GitHub and SonarQube after a crash (P07)`. Do not push. Report the results.

