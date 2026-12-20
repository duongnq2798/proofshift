# P12l — Check Tirion before touching an issue; let the operator ask Triage again

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened (crew run on Timber, 2026-12-21 05:23, `--triage model --max-issues 2`)

The operator started the crew from a shell whose `PATH` did not contain `~/.local/bin`, where `tirion` lives. For each of the two issues (`b38cc46019`, `079306f9a3`) the crew ran setup (about 40 s each), started Tirion, got `exit=1` within 2 seconds and `no result file`, retried once, and moved the record to `REFUSED` with "retries exhausted". The budget charged $0.25 per attempt ($1.00 in all) for runs that never started. Two good issues were refused because of the operator's shell, not because of the issue.

The same run showed that model triage was never exercised: `crew requeue` saves a `fixer` decision for the key ("an operator who requeues has decided"). After a requeue, Triage is never asked, so a requeued issue cannot be used to check the model's decision.

## Fix

1. **Preflight.** Before the first scout, `crew` checks that the Tirion command can run: resolve it the way `runTirion` will (`opts.command ?? "tirion"`, honoring `PATH`) and run `tirion --version` with a short timeout (for example 30 s). If that fails (not found, non-zero exit or timeout), log one `crew` event `preflight: tirion not runnable: <reason>`, print it, and exit non-zero **without** scouting, triaging, preparing a worktree or changing any record. `--dry-run` runs the same check, and when it fails it only warns.
2. **A Tirion that did not start is not an attempt.** If Tirion exits within the first few seconds without writing a result file and its output says the command was not found (ENOENT, exit 127 or "command not found"), classify it as an infrastructure error. Stop the crew the same way a spend-cap stop does, leave the record in the state it was in before Tirion started (`WORKTREE_READY`), do not count an attempt and do not charge the $0.25 unknown-cost estimate. A Tirion that started and then failed is still an ordinary `attempt_failed`.
3. **`crew requeue <keys> --reason "…" --retriage`.** With `--retriage`, requeue does everything it does now except saving the operator's `fixer` decision. If there is a saved triage decision for the key, delete it, so the next crew start runs Triage on it in whatever `--triage` mode that run uses. The `requeued` ledger event's detail ends with ` (retriage)`. Without the flag, behavior is unchanged. Update `REQUEUE_USAGE` and the CLI usage text.
4. Tests:
   - the preflight failure stops the crew before any scout or record change;
   - a passing preflight continues;
   - a "command not found" Tirion leaves the record `WORKTREE_READY` with no attempt counted and no estimate charged;
   - an ordinary non-zero Tirion exit is still `attempt_failed`;
   - `--retriage` removes the saved decision and logs ` (retriage)`;
   - requeue without the flag still saves the `fixer` decision.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(crew): preflight Tirion, do not burn attempts on a missing binary, requeue --retriage (P12l)`. Do not push.
