# P12f — A baseline that crashed is not a baseline: link every package's dependencies, and never compare against a broken run

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What happened (real Timber run, 2026-12-20, keys `68eda475c6`, `1b62d55f88`, `67c304cffc`)

Three correct one-line fixes in `source-scraper/src/report.ts` (S2871) were **refused by the behavior gate for a regression that did not exist**:

- `verify` selected `cd source-scraper && npm run lint && npm test` (passed) and skipped the other package items. The `make monument/silhouette-gate MONUMENT=chua-mot-cot` item (mode `no-regression`) always runs.
- To record its baseline, `checkoutBase` made a temp worktree of `7ed6dc8` and `linkDependencies` linked `node_modules` only for the root and the **selected** items' packages (`src/verify.ts`: `packages = selected.flatMap(itemPackage)`). The silhouette gate runs `cd orchestrator && npx tsx src/cli.ts silhouette …`, and `orchestrator/node_modules` was not linked.
- The baseline run crashed: `Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@sentry/node' imported from /tmp/proofshift-base-68eda475c6-…/base/orchestrator/src/instrument.ts`. The defect parser counted that as `count: 2` and saved it in `.proofshift/baselines/7ed6dc8…/12435f99f3715b8b.json`.
- The head run was healthy: `Silhouette gate fail for chua-mot-cot: 31 audit(s), 8 defect(s)` (the real baseline is 8). The gate saw `defect count grew from 2 to 9` and refused, twice per issue, then `retries exhausted`. Tirion was even told in its retry prompt that the gate had failed, and it rightly said the failure looked unrelated to its change.

Earlier issues passed only because they touched `orchestrator`, so its `node_modules` happened to be linked.

## Fixes

1. **Link every installed package in the base checkout.** Link `node_modules` for the root and for every directory in the worktree that has a `node_modules` folder (at least every item's package and every directory a `setup` command `cd`s into; scanning one level of subdirectories of the worktree is fine). Not only the selected items' packages.
2. **Detect a broken run.** A run whose output shows an environment failure, not a code defect, is `broken`: `ERR_MODULE_NOT_FOUND`, `Cannot find module`, `Cannot find package`, `command not found`, `ENOENT` on the command itself, or a timeout. For an item that has its own summary line (the silhouette regex), a run whose output has no summary line is also `broken`.
   - A **broken baseline** is never saved. Retry it once with dependencies linked again. If it is still broken, the verify outcome is `error: baseline broken: <first matching line>`, not `fail`.
   - A **broken head run** is also `error`, not a regression.
   - A verify `error` must not count a Tirion attempt and must not send the issue back to Tirion. Refuse the record with `behavior gate could not run: <reason>` so it shows in the report under what broke, and so an operator can `requeue` it.
3. **Throw away bad baselines already on disk.** When reading a saved baseline, treat it as missing if its lines show the environment-failure patterns above. The bad file for `7ed6dc8` from this run must not be reused.
4. **Tests** built from the real outputs above (fakes, no network): the base checkout links `orchestrator/node_modules` even when only `source-scraper` is touched; a baseline with `ERR_MODULE_NOT_FOUND` is not saved and gives `error`, not `fail`; a saved bad baseline is ignored and recorded again; a real regression (8 → 9 defects with healthy runs) still fails; a verify `error` does not call Tirion and does not count an attempt.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(verify): link every package in the base checkout; a crashed baseline is an error, not a regression (P12f)`. Do not push. In your answer, list the files changed and the new tests.
