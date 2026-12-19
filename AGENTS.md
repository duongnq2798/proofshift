# AGENTS.md — conventions for ProofShift

- TypeScript ESM, Node >= 22.18, vitest for tests, eslint for lint.
- Import Omega only from `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`. Never use the `@omega/*` scope.
- No secrets in code or tests. Variable names go in the example env file; values stay in `.env` (git-ignored).
- Small functions, cognitive complexity under 15, every module has unit tests.
- Before finishing a task run exactly `npm test`, `npm run lint` and `npm run typecheck` (no pipes, no command substitution, no inline scripts).
