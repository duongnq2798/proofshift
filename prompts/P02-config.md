# P02 — Config loader

Follow `AGENTS.md`. Read section 3 of `docs/SPEC.md` (the `proofshift.yml` example).

## Build `src/config.ts`

- `loadConfig(path: string): Promise<ProofShiftConfig>` reads YAML (package `yaml`) and validates it with a zod schema. On failure, throw an error whose message lists every invalid field path and why (do not print the whole file).
- Schema:
  - `budget_usd`: positive number, default 15.
  - `max_retries_per_issue`: integer 0–5, default 2.
  - `pacing`: `{ sonar_poll_seconds` (default 30), `sonar_timeout_minutes` (default 20) `}`.
  - `targets`: non-empty array of:
    - `name` (slug), `repo` (`owner/name`), `sonar_project` (string), `base_branch` (default `main`), `workdir` (optional local clone path).
    - `verify_cpu`: non-empty array where each item is either a string (meaning `{ cmd, mode: "pass" }`) or `{ cmd: string, mode: "pass" | "no-regression", cwd?: string }`. Normalize to the object form.
    - `verify_e2e_optional`: same item shape, default `[]`.
    - `refuse_paths`: array of glob strings, default `[]`.
    - `issue_filter`: `{ types` (subset of `CODE_SMELL | BUG | VULNERABILITY`, default all three), `max_severity` (`INFO | MINOR | MAJOR | CRITICAL | BLOCKER`, default `CRITICAL`), `priority_rules` (string array, default `[]`) `}`.
  - Target `name`s must be unique.
- `isRefusedPath(config target, filePath): boolean` using glob matching (use Node's built-in `path.matchesGlob` if available in Node 22.18+, otherwise a tiny dependency-free matcher you write and test).
- `severityRank(severity)` helper for comparisons.

## Also create

- `proofshift.example.yml` with two targets:
  1. `timber`: repo `duongnq2798/timber-nightshift-target`, sonar_project `duongnq2798_timber-nightshift-target`, the `verify_cpu` list from SPEC section 3 (silhouette gate for `chua-mot-cot` is `no-regression`, for `khue-van-cac` is `pass`), the refuse_paths from SPEC section 3, priority_rules `typescript:S2871` and `typescript:S8786`.
  2. `express-svc`: placeholder repo `OWNER/express-target`, `verify_cpu: ["npm run lint", "npm test"]`, refuse_paths `["src/auth/**"]`.

## Tests (`test/config.test.ts`)

Cover: the example file loads; defaults are applied; string verify items are normalized; a missing `targets` gives a readable error naming the path; duplicate target names are rejected; refuse_paths glob matching (`.github/workflows/ci.yml`, `scripts/gpu/x.py`, a nested `**` case, and a non-match).

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `feat(config): load and validate proofshift.yml (P02)`. Do not push. Report the three results.

