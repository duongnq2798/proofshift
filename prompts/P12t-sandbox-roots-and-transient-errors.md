# P12t: sandbox roots for `worktree_dir`, "never started" Tirion runs, and transient network errors

## What happened (long run 2026-12-21, 08:17–09:24)

P12r added a per-target `worktree_dir`, and the `express` target sets it to `../crew-worktrees/express`. The unit tests passed, but the live run broke:

1. **The sandbox refused every Express Tirion run.** `src/tirion.ts` builds the Tirion supervisor with `new LocalSandbox({ mode: "local", root: projectRoot, ... })` and runs Tirion with `cwd: worktree`. A worktree outside `projectRoot` is outside the sandbox root, so the command never starts.
   - In the ledger it shows up as `tirion: class=attempt_failed exit=1 usdMicros=unknown`, about 0.1–1 s after `TIRION_RUNNING`, with no result file.
   - Every fixer-routed Express issue (about 18) burned both attempts this way and went to `REFUSED — retries exhausted`.
   - A manual `tirion --cd <that worktree>` from a shell works (exit 0), so Tirion itself and the worktree are fine.
2. **The budget charged $0.25 for each of those runs** (`UNKNOWN_RUN_MICROS`). That came to 37 × $0.25 = $9.25 for runs that never reached a model, so the night stopped with `budget` after 1h06m.
3. **Nothing in the ledger said why.** The Tirion stderr was not recorded, and the artifact only says "Tirion ended with attempt_failed (exit 1) and left no change."
4. **Transient network errors fail whole workflows.** `[crew] error: workflow failed in SONAR_PENDING; the next run resumes it` was logged three times; the Omega checkpoint says `"error": "fetch failed"`. The crew line does not include that message. A record that failed in `SONAR_PENDING` (an open PR) then waits until the next process starts, because `unfinishedFirst()` only runs at startup.

## What to build

### A. Sandbox roots cover every worktree
The Tirion runner must be able to run in any target's worktree root, whether that is the default `.proofshift/worktrees/<target>` or a `worktree_dir`.
- Pick the simplest correct design after reading how `LocalSandbox`/`CommandSubagentRunner` from `@future-agi/omega-core` are used in `src/tirion.ts` and wired in `src/crew-wiring.ts`. Check `node_modules/@future-agi/omega-core/dist/*.d.ts` for what `LocalSandbox` accepts. Two possible designs:
  - one sandbox whose root is the common ancestor of the project root and all worktree roots, or
  - one sandbox or supervisor per target with that target's worktree root.
- Do not widen it further than needed.
- Add a test that a target with `worktree_dir` outside the project root gets a runner whose sandbox accepts that cwd. If possible, exercise the real `LocalSandbox` check rather than a mock.

### B. "Never started" is not an attempt and not a spend
When a Tirion run ends without the process ever starting, it is infrastructure, not the issue's fault. That covers a sandbox refusal, a spawn error and ENOENT. Detect it from what Omega/the runner reports, not from wall time alone.
- Record it in the ledger as `tirion: class=not_started ... usdMicros=0 reason=<first line of the error>`. It costs $0.
- Do not count it as an attempt.
- Stop the crew through the existing infrastructure path (`stopForInfrastructure`), leaving the record QUEUED or as it was, the way P12l's preflight does.
- Keep `usdMicros=unknown` with the $0.25 estimate only for runs that did start and left no result file.

### C. Say why it failed
- When Tirion exits non-zero, put the last ~5 non-empty lines of its stderr/stdout, trimmed to ~500 chars, in the ledger `tirion` event detail (`tail=...`) and in the artifact feedback.
- `[crew] error: workflow failed in <state>` must include the underlying error message, for example `...: fetch failed`.

### D. Transient network errors
- Retry Sonar and GitHub HTTP calls that fail with a network-level error (`fetch failed`, ECONNRESET, ETIMEDOUT, EAI_AGAIN, or HTTP 502/503/504) up to 3 times, with backoff of 2 s, 5 s and 10 s. Use an injectable sleep so tests are instant. Do not retry 4xx.
- Log each retry once, for example as `warning`.
- In the crew loop, records left unfinished mid-night (not QUEUED, not terminal) must be resumed in the same process. Call `unfinishedFirst()` again after each `refreshBacklog()`. Keep the existing `MAX_FAILURES_PER_ISSUE` guard, so one bad record cannot loop forever.

## Tests
- A: the sandbox accepts a worktree outside the project root when `worktree_dir` says so.
- B: a not-started run logs `class=not_started usdMicros=0`, does not bump `attempt`, does not change the budget, and stops the crew as infrastructure.
- C: the tail of the output appears in the ledger detail, and the crew error line carries the cause.
- D: a `fetch failed` followed by success passes after a retry. A 404 is not retried. An unfinished SONAR_PENDING record is resumed after the next scout in the same process.
- Keep the whole suite green, and run `npm run lint`, `npm run typecheck` and `npm test`.

## Rules
- Do not change `proofshift.yml`, the quality gate or any target repo.
- Do not rewrite `runs/*/ledger.jsonl`; it is append-only.
- Add one row to the README's "What went wrong" table: P12r moved Express worktrees outside the sandbox root; every Express Tirion run was refused before starting and charged $0.25 of phantom budget; fixed in P12t.
- Commit message: `fix(tirion): sandbox covers worktree_dir; never-started runs are infrastructure at $0; network retries`.
