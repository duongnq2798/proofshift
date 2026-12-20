# P12a — Fixes found by the first real run

Follow `AGENTS.md`. On 2026-12-20 we ran the crew for real against this repo (`npm run crew -- --config proofshift.yml --target proofshift --triage rules`). PR #1 was fixed, gated and merged. The run also exposed these bugs. Read `runs/2026-12-20/ledger.jsonl` and `.proofshift/checkpoints/71c92f021a.json` to see them. Fix each one, with a test.

1. **The result file folder is never created.** Tirion does not create the parent folder of `--result-file`. It prints `warning: --result-file … failed: No such file or directory` and carries on. So `runTirion` read nothing: `usdMicros` became 0, `finalText` was empty, and Tirion's summary was lost. Create the parent folder before every call. If the file is still missing after the run, record the cost as **unknown** (`usdMicros: null`), not 0, and log `tirion: no result file (cost unknown)`. Make the budget, the ledger and the Morning Report handle `null` as unknown (the report prints "unknown" and counts it in a "runs with unknown cost" line; the budget treats unknown as a conservative estimate of 0.25 USD per run and says so).

2. **A diff was thrown away because Tirion said "incomplete".** In `fixOnce`, only `ok` and `permission_fail` are "usable". Issue `71c92f021a` had the correct one-line fix in its worktree, but Tirion exited 1 (its own test run failed inside its sandbox, see 3) and we refused it. The behavior gate is the authority, not Tirion's opinion of itself. New rule: for every class except `interrupted`, `retryable` and `unknown_session`, if the worktree has a diff, commit it and send it to the verifier. Record Tirion's own verdict in the ledger as `tirion_self=<class>`. Only "no diff" counts as a failed attempt.

3. **Tirion's sandbox cannot run our git tests.** Inside Tirion's sandbox, `test/git.test.ts` and `test/plug-fixture.test.ts` fail with `Invalid cross-device link` when they `git push` to a local bare repo. Add an optional per-target `fixer_test: string` to the config. `buildFixPrompt` uses it instead of the default `npm --prefix <pkg> test`. For the `proofshift` target in `proofshift.yml`, set it to a plain command that excludes those two files. Use whatever exclude flag our vitest version really supports; check `node_modules/vitest/package.json` and `npx vitest --help`. The command must contain no `$(...)` or other substitution, because `fail-on-ask` refuses it. Also add one sentence to the fix prompt: a test that fails only with `Invalid cross-device link` is a sandbox limit, so do not try to fix it; the verifier runs the full suite outside the sandbox.

4. **Rule-based triage reports fake token counts.** In `--triage rules` mode the ledger showed `tokens=7551`. No model ran, so tokens and cost must be `0`, and the line must say `mode=rules`.

5. **An operator needs a way to retry a refused issue.** Add `npm run crew -- requeue <key> [<key>…] --reason "<text>"`. It moves a `REFUSED` record back to `QUEUED`, resets `attempt` to 0, resets the worktree to the record's base, and appends a ledger event `kind: "requeued"` with the operator's reason. This is the only way out of `REFUSED`: it is an explicit operator edge in the state table (`REFUSED → QUEUED`, operator only). The automatic workflow can never take it. The Morning Report lists requeues under "What broke, and what we did about it".

6. **The PR title was generic** ("fix issue in src/plug-probe.ts"). Use Tirion's summary when we have it. Otherwise use `fix(<rule>): <first 60 chars of the Sonar message> (<file>:<line>)`.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `fix(crew): lessons from the first real run (P12a)`. Do not push. In your answer, list each fix with the test that covers it, and the exact `fixer_test` command you chose.

