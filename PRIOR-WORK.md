# Prior work

## ProofShift

ProofShift was written from scratch during the Night Shift hackathon week. Its first commit is `d827d13` on 2026-12-19 (`git log --reverse`). No code was copied from another project.

## Timber: a target, not a source

Timber (`duongnq2798/timber`, v5.0.0, last commit 2026-12-18) is an earlier project by the same author. ProofShift uses it **only as an external target repo**. A copy, `duongnq2798/timber-nightshift-target`, is the repo the crew opens PRs against.

ProofShift does not import or reuse any Timber code, including `timber/orchestrator`. Timber's commands appear in `proofshift.yml` only as the target's `setup` and `verify_cpu` commands, which the crew runs against the target. The SonarQube project for it (project B, `duongnq2798_timber-nightshift-target`) was created during the hackathon.

## Tools and packages ProofShift depends on

These existed before the hackathon and are not ours:

- **Tirion**, the coding agent that makes every change the crew proposes.
- **Omega**, `@future-agi/omega-core` 1.5.0 (the version in `package.json`).
- **SonarQube Cloud**, for the backlog, the PR quality gate and the measures.
- **The GitHub CLI** (`gh`).
- The npm packages in [`package.json`](package.json): `yaml` and `zod` at run time; `@types/node`, `eslint`, `tsx`, `typescript`, `typescript-eslint` and `vitest` for development.

## Done during the hackathon week

- The four spikes, S1–S4 (see [`docs/SPEC.md`](docs/SPEC.md)).
- Both SonarQube projects: project A for this repo (`duongnq2798_proofshift`) and project B for the Timber target.
- All of ProofShift's code, tests and docs, built with Tirion from the task prompts in [`prompts/`](prompts/).
