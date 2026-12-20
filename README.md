# ProofShift

ProofShift is a crew of agents on Omega (Future AGI) that works through a repository's real SonarQube backlog overnight. Every code change is handed to Tirion through `tirion --prompt`, and a change is merged only when both the SonarQube pull-request quality gate and the repository's own behavior checks pass.

**Status:** work in progress (Night Shift hackathon, Dec 2026).

## Install and test

Requires Node >= 22.18.

```sh
npm install
npm test
npm run lint
npm run typecheck
```

Copy the example environment file to `.env` and fill in the values when running the crew.

```sh
npm run crew -- --config proofshift.yml --hours 7 [--target timber] [--max-issues N] [--dry-run] [--triage model|rules]
```

`--triage model` (default) runs the Omega Triage agent on `claude-haiku-5-5` and needs `ANTHROPIC_API_KEY`; without one it exits with an error. `--triage rules` runs the same agent, handoffs and `needs_human` approval policy, driven by a deterministic rule provider (`src/triage-rules.ts`): auth, crypto, CI, deployment, files next to `refuse_paths`, `typescript:S4036` outside `test/` and `scripts/`, and any VULNERABILITY above MAJOR go to `needs_human`; the mechanical rules and every other CODE_SMELL go to `fixer`; the rest default to `fixer`. Every triage ledger event records `mode`, and the Morning Report says which one decided.

A target's optional `setup` commands (for example `npm ci`) run once in each fresh issue worktree; a `.proofshift-setup.json` marker (git-excluded, never committed) skips them next time. A failing setup refuses the issue with `setup failed: <cmd>`.

`npm run crew -- requeue <key> [<key>…] --reason "<text>"` is the only way out of `REFUSED` (an operator-only edge, `REFUSED → QUEUED`; the workflow never takes it). It resets `attempt` to 0 and the worktree to the record's base, tells the planner the fixer may take the issue, and appends a `requeued` ledger event with your reason; the Morning Report lists it under "What broke, and what we did about it".

`npm run crew -- note --about <ISO time> "<text>"` records why something happened (for example why a run was stopped) without rewriting history: it appends an `operator_note` ledger event stamped with the real current time, to the ledger of the night it is about. The Morning Report shows it under "What broke, and what we did about it" at its `about` time, labelled `operator note, written <ts>`.

A target may set `fixer_test` (a plain command, no `$(...)`) to replace `npm --prefix <pkg> test` as the one check Tirion may run, for tests its sandbox cannot run. The behavior gate (`verify_cpu`) still runs everything. When Tirion leaves no result file its cost is `unknown` (`usdMicros=unknown`): the budget counts 0.25 USD for that run and the report says so.

The crew sweeps stale Tirion sessions and reconciles saved issues, then loops Scout → Triage → Planner → one issue at a time until the deadline, the budget or the backlog runs out. `--dry-run` prints the plan without touching git or Tirion. SIGINT/SIGTERM stops new work and lets the issue in flight finish (a second signal exits at once; reconcile recovers the rest).

## Tools used to build this

This project is built with Tirion as the main coding agent. Claude Code was used as a secondary tool for planning, spikes and review.

## License

MIT
