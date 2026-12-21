# P12u: connect timeout for Sonar and GitHub calls (Node happy-eyeballs)

## What happened

During the long run on 2026-12-21, the crew logged `warning: retrying SonarQube request ... after: fetch failed` many times an hour. Some records used up all three retries and waited for the next scout.

The operator measured it from the same WSL machine:
- **Sequential calls:** `curl` and Node `fetch` both succeeded 20/20 with no gap between calls.
- **Node `fetch` every 20 s,** which is the crew's Sonar poll rhythm, failed 2 of 14 times with `cause.code = ETIMEDOUT` after about 1.0–1.2 s.
- **The same probe with `node --network-family-autoselection-attempt-timeout=2000`** succeeded 20/20.

So the cause is Node's default happy-eyeballs attempt timeout (250 ms per address). It is too short for this network path, and `fetch failed` hides the real cause.

## What to build

1. **Raise the attempt timeout.** At crew process start, in the CLI entry before any network call, call `net.setDefaultAutoSelectFamilyAttemptTimeout(ms)` from `node:net`.
   - The default is 2000 ms.
   - The environment variable `PROOFSHIFT_CONNECT_ATTEMPT_MS` overrides it; ignore invalid values with a warning.
   - Do it for every subcommand that makes HTTP calls (crew, report, requeue if it does any).
2. **Say the real cause.** Wherever P12t logs a retry or a `fetch failed`, include `error.cause.code` and `error.cause.message` when present. For example: `fetch failed (ETIMEDOUT: connect ETIMEDOUT 18.66.102.99:443)`. Apply the same in the crew's `workflow failed in <state>: ...` line.
3. **Treat `ETIMEDOUT` and `UND_ERR_CONNECT_TIMEOUT`** as retryable network errors, if P12t's list does not already include them.

## Tests

- A unit test that the CLI applies the attempt timeout: inject the setter or check `net.getDefaultAutoSelectFamilyAttemptTimeout()` after start-up, both with the env override and with an invalid value.
- A unit test that the error formatter includes `cause.code` and `cause.message`.
- Keep the whole suite green, and run `npm run lint`, `npm run typecheck` and `npm test`.

## Rules

- Do not change `proofshift.yml`, the quality gate or any target repo.
- Add one row to the README's "What went wrong" table: frequent `fetch failed` during the long run; the cause was Node's 250 ms happy-eyeballs attempt timeout on this network path (ETIMEDOUT after about 1 s); fixed by a 2 s attempt timeout in P12u. Measured: 2/14 failures before, 0/20 after.
- Commit message: `fix(net): 2s happy-eyeballs attempt timeout; log the network error's cause`.
