# P08a — Behavior gate and the per-issue Omega workflow

Follow `AGENTS.md`. Read `docs/SPEC.md` sections 0 (Omega facts, S4 results), 3, 4 and 5. Reuse `src/config.ts`, `src/sonar.ts`, `src/tirion.ts`, `src/git.ts`, `src/state.ts`, `src/store.ts`, `src/reconcile.ts`.

## 1. `src/verify.ts` — the behavior gate

- `runVerify(worktree, items, { baselineDir, key })` runs each `verify_cpu` item with `execFile("bash", ["-lc", cmd], { cwd })` and a per-command timeout of 10 minutes. It returns `{ ok, results: [{ cmd, mode, exitCode, durationMs, outputTail }] }`.
- `mode: "pass"`: ok means exit code 0.
- `mode: "no-regression"`: a baseline for this command is recorded **once per base sha** (`<baselineDir>/<baseSha>/<hash(cmd)>.json`) by running the command on a clean checkout of the base. The output is reduced to a normalized defect set: lines that look like defects or failures, with timings and numbers like `1172 ms` or `$0` stripped. The check passes when the head's defect set is a subset of the baseline's (no new defects) and the count does not grow. Store both sets in the result so the Morning Report can show them. Timber's silhouette gate prints `Silhouette gate fail for chua-mot-cot: 31 audit(s), 8 defect(s), ...`. Make the parser handle that summary line, plus generic `FAIL`/`✗`/`error` lines.
- Run only the items whose `cwd`/package is touched by the diff, plus the always-on root items (lint, typecheck). Keep a `--all` option to run everything.
- Tests: pass/fail modes; no-regression with the same defects passes; a new defect fails; a lower count passes; the baseline is computed once and reused (count the calls with a fake runner).

## 2. `src/workflow.ts` — one Omega workflow per issue

Use `defineWorkflow`, `toolStep`, `tool`, `outputStep` and `AgentWorkflowRunner` from `@future-agi/omega-core`. Check the real signatures in `node_modules/@future-agi/omega-core/dist/index.d.ts`. Cookbook recipe 39 uses `defineWorkflow({ id, name, steps }).workflow`, `new AgentWorkflowRunner({ runtime, agents, onEvent })`, `runner.run(workflow, { input })`, events with `kind === "workflow.checkpointed"` carrying `event.checkpoint`, and `runner.resume(workflow, { input }, { checkpoint })`, which starts at `checkpoint.nextNodeIds` and **re-runs the step that was in flight**.

Steps, all deterministic tool steps (no model calls here):

1. `prepare`: `ensureWorktree`, record `WORKTREE_READY`.
2. `fix`: `runTirion` with session id `ps-<key>` and the prompt from `buildFixPrompt`; then `commitWithTrailers` if there is a diff; then `assertDiffScope` (out of scope → REFUSED with the file list).
3. `verify`: `runVerify` (pass → `LOCAL_VERIFIED`, fail → `LOCAL_VERIFY_FAILED`, then a retry through `fix` with the failing output appended to the prompt, or REFUSED after `max_retries_per_issue`).
4. `pr`: `pushBranch` + `createPr` (idempotent). PR body: issue, rule, Tirion summary, behavior gate table, `ProofShift-Key`.
5. `gate`: poll `getPullRequestGate` + `getPullRequestAnalysis` until the gate is `OK`/`ERROR` **for the current head sha**, or until the timeout. `ERROR` → GATE_FAILED → retry through `fix` with the failed conditions and the new issues on the PR, or REFUSED.
6. `merge`: `mergePr(..., expectedHeadSha)` → MERGED.

Every step must be safe to re-run, because Omega re-runs the in-flight step after a crash. Each step first checks the record state and reality (reuse `reconcile`) and returns early if its work is already done. After each step, save the `IssueRecord` (CheckpointStore) and append a ledger event.

Persist each Omega checkpoint to `.proofshift/checkpoints/<key>.omega.json` (temp file + rename, awaited inside `onEvent`). `runIssue(record, deps)` resumes from that file when it exists, and runs fresh otherwise.

`OmegaRuntime` / `ProviderRegistry` / `ToolRegistry`: build whatever `AgentWorkflowRunner` needs with no model provider, since this workflow has no agent steps. If the runner insists on a provider, register a stub that throws if it is ever called.

Tests (`test/workflow.test.ts`) with all deps faked: the happy path reaches MERGED and calls Tirion once; a resume from a checkpoint saved after `fix` does **not** call Tirion again; a gate ERROR triggers one retry and then a merge; retries exhausted → REFUSED; out-of-scope diff → REFUSED; running `runIssue` again on a MERGED record does nothing.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `feat(workflow): behavior gate and checkpointed per-issue Omega workflow (P08a)`. Do not push. Report the results and any Omega API detail that differed from this prompt.

