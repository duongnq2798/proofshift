# P12r — per-target `worktree_dir`

## Why

The third target, `express` (Express v5.3.0), was refused in its first live run. The fix itself was not the problem: both verify commands failed because of where the crew keeps worktrees.

At the moment every worktree lives at `<projectRoot>/.proofshift/worktrees/<target>/<key>`. For Express that path breaks two things:

1. **ESLint.** Express uses ESLint 8.47. Started inside the worktree, it searches the parent directories, finds ProofShift's own `eslint.config.js`, switches to flat-config mode and ignores every file. The result is "all of the files matching the glob pattern "." are ignored", exit 2.
2. **Tests.** Express's `res.sendFile` (through `send`) refuses any absolute path with a dot segment, and here `.proofshift` is one. So the sendFile tests return 404 or hang, and `npm test` runs into the timeout.

In the same tree outside `.proofshift`, both commands pass: 1261 tests in about 4 seconds, and lint exits 0.

## What to build

Add an optional per-target setting `worktree_dir` to the target schema in `src/config.ts`, next to `workdir`.

- **When it is set:** that target's worktrees live at `<resolved worktree_dir>/<key>`. A relative path resolves against the project root, the same way `workdir` does.
- **When it is not set:** nothing changes, and worktrees stay at `.proofshift/worktrees/<target>/<key>`.

Every place that builds a worktree path must use one shared helper, so the paths cannot drift apart. Today those places are:

- `src/crew-wiring.ts`: `worktreeRoot`, which also feeds `rootFor`, workflow-ops and reconcile.
- `src/requeue.ts`: `worktreeFor` in `createRequeueDeps`. Requeue has to reset the same worktree that the crew created. `createRequeueDeps` currently takes only `projectRoot`, so it must also get the loaded config, or another way to find a target's `worktree_dir`. A requeue for a target with `worktree_dir` must reset the worktree there and not under `.proofshift`. Requeue is run without `--config` (`npm run crew -- requeue <keys> --reason "…"`), so read `proofshift.yml` from the project root by default, the way the crew command finds it. If no config file exists, fall back to the default path.
- Any other place you find that builds `worktrees/<target>/<key>`, for example the start-up sweep and the report. Search for them.

Validation: `worktree_dir` must be a non-empty string. Reject it at config load if it resolves to a path inside the target's own `workdir`/repo clone. Give an error message that names the target.

## Tests

- A config test that `worktree_dir` is optional and parses.
- A test that the shared helper returns `.proofshift/worktrees/<target>/<key>` by default and `<resolved worktree_dir>/<key>` when the setting is present. Cover both a relative and an absolute path.
- A requeue test that a record for a target with `worktree_dir` is reset at that location.
- Keep the whole suite green.

## Then

Document `worktree_dir` in the config section of the README in one or two sentences, with the reason: some repos' tools behave differently under a dot-directory or under another project's ESLint config.

Do not change `proofshift.yml`; the operator will add `worktree_dir` to the express target. Do not change the quality gate or any target repo.

Run `npm run lint`, `npm run typecheck` and `npm test` before finishing. Commit with a message like `feat(config): per-target worktree_dir (worktrees outside .proofshift)`.
