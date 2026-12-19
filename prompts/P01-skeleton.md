# P01 — Project skeleton

You are building **ProofShift** in this repository. Read `docs/SPEC.md` first (it is written in Vietnamese; sections 0, 3, 4 and 5 matter most). ProofShift is a crew of agents on Omega (Future AGI) that works through a repository's real SonarQube backlog overnight, hands every code change to Tirion through `tirion --prompt`, and merges a change only when both the SonarQube pull-request quality gate and the repository's own behavior checks pass.

This task is only the skeleton. Do not implement agents yet.

## Create

1. `package.json`
   - `"name": "proofshift"`, `"type": "module"`, `"license": "MIT"`, `"engines": { "node": ">=22.18" }`.
   - scripts: `build` (tsc), `typecheck` (tsc --noEmit), `test` (vitest run), `lint` (eslint .), `crew` (placeholder that prints "not implemented yet" and exits 1), `plug-test` (same placeholder), `report` (same placeholder).
   - dependencies: `@future-agi/omega-core@1.5.0`, `zod`, `yaml`.
   - devDependencies: `typescript`, `vitest`, `eslint`, `typescript-eslint`, `@types/node`, `tsx`.
   - **Never** add any package from the `@omega/*` npm scope. Omega's cookbook imports `@omega/core`; that name is internal to its monorepo. Always use `@future-agi/omega-core`.
2. `tsconfig.json`: strict, ES2023, `module`/`moduleResolution` NodeNext, `outDir: dist`, include `src`, `scripts`, `test`.
3. `eslint.config.js` (flat config with typescript-eslint recommended).
4. `vitest.config.ts`.
5. `src/index.ts` exporting a `VERSION` constant, and `test/smoke.test.ts` that checks it, so `npm test` has one real test.
6. `.env.example` with names only, no values:
   `GITHUB_TOKEN`, `SONAR_TOKEN` (optional: public SonarQube Cloud projects are readable without it), `TIRION_BUILD_PROVIDER_PROFILE`, `TIRION_BUILD_BASE_MODEL`, `TIRION_VORTEX_TOKEN`, `TIRION_VORTEX_CLOUD`, `TIRION_VORTEX_ORGANIZATION`, `TIRION_VORTEX_PROJECT`.
7. `.gitignore`: `node_modules/`, `dist/`, `.env`, `.proofshift/`, `coverage/`.
8. `LICENSE`: MIT, copyright 2026 Duong Nguyen.
9. `README.md`: a short draft — what ProofShift is (one paragraph), status "work in progress (Night Shift hackathon, Dec 2026)", how to install and run tests. Add a section "Tools used to build this" that says the project is built with Tirion as the main coding agent, and that Claude Code was used as a secondary tool for planning, spikes and review.
10. `AGENTS.md`: the conventions every later task must follow:
    - TypeScript ESM, Node >= 22.18, vitest, eslint.
    - Import Omega only from `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`.
    - No secrets in code or tests.
    - Small functions, cognitive complexity under 15, every module has unit tests.
    - Before finishing a task run exactly `npm test`, `npm run lint` and `npm run typecheck` (no pipes, no command substitution, no inline scripts).
11. `.github/workflows/ci.yml`: on push and pull_request, Node 22, `npm ci --ignore-scripts`, then test, lint, typecheck. Pin actions to a major version.

## Finish

- Run `npm install`, then exactly `npm test`, `npm run lint`, `npm run typecheck`. Fix anything that fails.
- Commit everything with the message `chore: project skeleton (P01)`. Do not push.
- In your final answer list the files you created and the three command results.

