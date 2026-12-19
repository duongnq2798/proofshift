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

Copy the example environment file to `.env` and fill in the values when running the crew (not implemented yet).

## Tools used to build this

This project is built with Tirion as the main coding agent. Claude Code was used as a secondary tool for planning, spikes and review.

## License

MIT
