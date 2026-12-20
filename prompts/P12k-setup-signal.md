# P12k — A setup command killed by a signal is an interruption, not a refusal

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened (third real plug-test, `runs/2026-12-20/plug-test-165620.md`)

The plug-test ended at 17:00:19 and stopped the crew's whole process group. At that moment the restarted crew had just started the next issue, `b38cc46019`, and was running its `setup`. The `npm ci` child got the signal and exited, and the record was moved `QUEUED → REFUSED` with `setup failed: cd texture-pipeline && npm ci --ignore-scripts --no-audit --no-fund`. The same command succeeds when run again in that worktree. The issue was refused for something that was not its fault, and only `crew requeue` can bring it back.

## Fix

1. When a `setup` command ends because of a signal (killed, `SIGTERM`, `SIGINT`, exit code 130 or 143, or the crew is shutting down), do not refuse the record. Leave it `QUEUED` (or `WORKTREE_READY`), do not write the setup marker, and log `setup interrupted: <cmd>`. Reconcile picks it up on the next start.
2. A real setup failure (a non-zero exit without a signal, while the crew is not shutting down) still refuses with `setup failed: <cmd>`.
3. The same rule for a `verify_cpu` command killed by a signal during shutdown: an interruption, not a defect (P12f already makes it `error`; make sure it is not a refusal when the crew is shutting down).
4. Tests: setup killed by a signal leaves the record queued and unmarked; a real setup failure still refuses; a verify command killed during shutdown does not refuse.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(setup): a signal is an interruption, not a refusal (P12k)`. Do not push.
