# P04 — Tirion worker (Omega CLI subagent)

Follow `AGENTS.md`. Read `docs/SPEC.md` section 0 ("Omega" and "S3" bullets) and section 4 ("Hợp đồng gọi Tirion"). Everything below was verified on 2026-12-19 with Tirion 0.5.0.983 and `@future-agi/omega-core@1.5.0`.

## Facts you must respect

- Tirion **appends stdin to the prompt**. We send the full task on stdin and pass only `--prompt "Do the task given on stdin."`. Never send the task both ways.
- Session ids are **chosen by us**: `--session-id ps-<issueKey> --resume-existing`. The same command starts the session the first time and reopens it after a crash. Ids are ASCII slugs, at most 128 characters, and must not start with `sess_`.
- Exit codes: 0 success · 1 incomplete/failed/permission_fail · 2 bad arguments · 3 unknown session or name · 75 provider connection lost (safe to rerun) · 130/143 interrupted or `--timeout` expired.
- `--format result-json --result-file <path>` writes one JSON object with `final_text`, `outcome.status`, `session_id`, `exit_classification` (`success | incomplete | failure | permission_fail | structured_output_invalid | budget_cap | connection_lost | cancelled`) and `usage.session.estimated_usd_micros`.
- `--prompt-permission-mode fail-on-ask` refuses any request that would ask a person. Shell commands with command substitution, eval or inline interpreters (`node -e`, `$(...)`) are refused under it. Plain `npm --prefix <pkg> test` is allowed.
- Omega API (import from `@future-agi/omega-core`, never `@omega/*`): `createShellSubagentProfile({ id, name, command, args, env, timeoutMs })`; `new LocalSandbox({ mode: "local", root, inheritEnv: false })` (the child only gets PATH, HOME, temp vars and the profile `env`); `new SubagentSupervisor({ store: new FileSubagentSessionStore(path) })` with `start({ task, profile, sandbox })`, `wait(id)`, `cancel(id, reason)`, `sweepStaleSessions()`, `dispose()`. The task is written to the child's stdin. Statuses: `succeeded | failed | timed_out | cancelled`. Check the real type signatures in `node_modules/@future-agi/omega-core/dist/index.d.ts` before you use them and adapt to what is actually exported.

## Build `src/tirion.ts`

- `buildTirionArgs(opts)` returns the argument array: `--prompt "Do the task given on stdin."`, `--cd <worktree>`, `--session-id <id>`, `--resume-existing`, `--build-provider-profile`, `--build-base-model`, `--format result-json`, `--result-file <path>`, `--prompt-permission-mode fail-on-ask`, `--timeout <s>`, `--max-model-requests <n>`. Validate the session id.
- `buildFixPrompt(issue, rule, target)` renders the task text: rule key, rule name, a trimmed rule description, file and line, the message, the allowed files (the issue file plus tests in the same package), the exact test command allowed (`npm --prefix <pkg> test`), "change nothing else", "do not commit", and "end your answer with a JSON block `{changed_files, summary, behavior_risk}`".
- `classifyTirionExit(code, result?)` → `"ok" | "attempt_failed" | "retryable" | "unknown_session" | "interrupted" | "permission_fail"` (permission_fail is its own class so the caller can still send an existing diff to the verifier).
- `runTirion(...)` uses `createShellSubagentProfile` + `SubagentSupervisor` (+ `FileSubagentSessionStore` at `.proofshift/subagents.json`). `timeoutMs` must be larger than Tirion's own `--timeout` (Tirion timeout + 60 s). Pass only the allowed env vars: `HOME`, `PATH`, `TIRION_HOME` if set, the `TIRION_BUILD_*` and `TIRION_VORTEX_*` vars. After the child exits, read the result file and return `{ class, exitCode, sessionId, usdMicros, finalText, structured }`.
- `sweepOnStartup()` calls `sweepStaleSessions()`.

Make the Omega calls injectable so unit tests never start a real Tirion or spend money.

## Tests (`test/tirion.test.ts`)

Args contain every flag in the right form; a session id starting with `sess_` or longer than 128 characters is rejected; the prompt contains the allowed test command and the "do not commit" rule; every exit code maps to the right class (including 75 → retryable and 143 → interrupted); a fake supervisor run returns the parsed result; the env passed to the child contains no unrelated variables (set a fake `SECRET_X` in the parent and check it is absent).

Also add `test/fixtures/tirion/result-success.json` and `result-permission-fail.json`. Copy their shape from the real files `~/nightshift/s3/run1-result.json` and `~/nightshift/s3/run2b-result.json` if you can read them. Otherwise write them by hand, keeping only the fields we use.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `feat(tirion): Omega-supervised Tirion worker with caller-assigned sessions (P04)`. Do not push. Report the results and any Omega signature that differed from this prompt.

