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
npm run crew -- --config proofshift.yml --hours 7 [--target timber] [--max-issues N] [--dry-run]
```

The crew sweeps stale Tirion sessions and reconciles saved issues, then loops Scout → Triage → Planner → one issue at a time until the deadline, the budget or the backlog runs out. `--dry-run` prints the plan without touching git or Tirion. SIGINT/SIGTERM stops new work and lets the issue in flight finish (a second signal exits at once; reconcile recovers the rest).

## Tools used to build this

This project is built with Tirion as the main coding agent. Claude Code was used as a secondary tool for planning, spikes and review.

## License

MIT
