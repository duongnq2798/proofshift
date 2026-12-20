# P12h — Let the real plug-test pass `--triage` (and `--hours`) through to the crew

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

`npm run plug-test` in real mode (no `--fixture`) launches the crew with only `--config`, `--target` and `--max-issues` (`scripts/plug-test.ts`, the crew flags builder). The crew defaults to `--triage model`, which needs `ANTHROPIC_API_KEY`. On our machine there is no key, so the real plug-test cannot run at all, and the README has to say "we have no recorded plug-test against the real services". We want that record.

## Fix

1. `src/plug-args.ts` accepts `--triage model|rules` and `--hours <n>`, validated like the crew's own flags. The plug-test passes them through to **both** crew launches (the one that gets killed and the restart), so the restart decides issues the same way as the first run.
2. The plug-test report states the triage mode used.
3. Tests: parsing of both flags (valid and invalid values), and the crew argument list for both launches includes them when given and leaves them out when not.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `feat(plug-test): pass --triage and --hours through to the crew (P12h)`. Do not push.
