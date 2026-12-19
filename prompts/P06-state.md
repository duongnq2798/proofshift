# P06 — Issue state machine, checkpoints and ledger

Follow `AGENTS.md`. Read `docs/SPEC.md` section 5.

## Build `src/state.ts`

- Types: `IssueState` = `QUEUED | WORKTREE_READY | TIRION_RUNNING | LOCAL_VERIFIED | LOCAL_VERIFY_FAILED | PR_OPEN | SONAR_PENDING | GATE_PASSED | GATE_FAILED | MERGED | REFUSED`.
- `IssueRecord`: `key`, `target`, `sonarIssueKey`, `rule`, `severity`, `filePath`, `line`, `baseSha`, `state`, `attempt` (Tirion attempts that counted), `tirionSessionId` (`ps-<key>`), `branch`, `prNumber?`, `headSha?`, `refusedReason?`, `history: { at, from, to, note }[]`.
- `transition(record, to, note, now)` is pure. It returns a new record and throws `IllegalTransitionError` for an edge that is not in the table below. A crash-recovery `resume` never counts as an attempt; only `TIRION_RUNNING → LOCAL_VERIFY_FAILED | GATE_FAILED` increments `attempt`.

  ```
  QUEUED → WORKTREE_READY | REFUSED
  WORKTREE_READY → TIRION_RUNNING | REFUSED
  TIRION_RUNNING → LOCAL_VERIFIED | LOCAL_VERIFY_FAILED | REFUSED | TIRION_RUNNING (resume)
  LOCAL_VERIFY_FAILED → TIRION_RUNNING | REFUSED
  LOCAL_VERIFIED → PR_OPEN
  PR_OPEN → SONAR_PENDING
  SONAR_PENDING → GATE_PASSED | GATE_FAILED | SONAR_PENDING
  GATE_FAILED → TIRION_RUNNING | REFUSED
  GATE_PASSED → MERGED | LOCAL_VERIFIED (main moved: rebase and re-verify)
  MERGED, REFUSED → (terminal)
  ```

- `nextAfterFailure(record, maxRetries)` returns `TIRION_RUNNING` or `REFUSED` (with reason `"retries exhausted"`).

## Build `src/store.ts`

- `CheckpointStore(dir)`: `save(record)` writes `<dir>/<key>.json` atomically (write to `<key>.json.tmp`, fsync, rename); `load(key)`; `list()`; `listUnfinished()` (not MERGED/REFUSED).
- `Ledger(dir, date)`: append-only `runs/<date>/ledger.jsonl`. `append(event)` writes one line `{ ts, agent, key?, from?, to?, kind, detail }` and fsyncs it; `read()` returns all events; a torn last line (from a crash mid-write) is ignored when reading, and the next append starts on a fresh line.

## Tests

`test/state.test.ts`: every allowed edge; several illegal edges throw; attempt counting (resume does not count); retries exhausted → REFUSED.
`test/store.test.ts`: save/load round trip; a leftover `.tmp` file from a simulated crash does not break `list()`; `listUnfinished`; ledger append/read; a torn final line is skipped and later appends still parse.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `feat(state): issue state machine, atomic checkpoints and ledger (P06)`. Do not push. Report the results.

