# P03 — SonarQube Cloud client

Follow `AGENTS.md`. Read section 0 of `docs/SPEC.md`, the S1 and S2 results: these endpoints were verified on 2026-12-19 and work **without a token** for public projects on `https://sonarcloud.io`.

## Capture real fixtures first

Use `curl` (one plain command each, no pipes into other programs, no command substitution) to save real responses for project `duongnq2798_timber-nightshift-target` into `test/fixtures/sonar/`:

- `issues-page1.json`: `https://sonarcloud.io/api/issues/search?componentKeys=duongnq2798_timber-nightshift-target&resolved=false&ps=50&p=1`
- `issues-page2.json`: same with `p=2`
- `measures.json`: `https://sonarcloud.io/api/measures/component?component=duongnq2798_timber-nightshift-target&metricKeys=ncloc,bugs,vulnerabilities,code_smells,cognitive_complexity,sqale_rating,reliability_rating,security_rating`
- `pr-gate.json`: `https://sonarcloud.io/api/qualitygates/project_status?projectKey=duongnq2798_timber-nightshift-target&pullRequest=1`
- `pr-list.json`: `https://sonarcloud.io/api/project_pull_requests/list?project=duongnq2798_timber-nightshift-target`
- `rule-S2871.json`: `https://sonarcloud.io/api/rules/show?key=typescript:S2871&organization=duongnq2798`

Also hand-write `pr-gate-error.json` (status `ERROR` with one failed condition) and `pr-gate-none.json` (status `NONE`) in the same shape as `pr-gate.json`.

## Build `src/sonar.ts`

A small client with an injectable `fetch` (for tests) and an optional token (`Authorization: Bearer <token>` only when present). Base URL defaults to `https://sonarcloud.io`.

- `searchIssues(project, { types, maxSeverity, statuses? })`: follows pagination (`ps=500`) until all issues are read; returns typed `SonarIssue` objects (`key, rule, severity, type, component, filePath, line, message, status`). `filePath` is the part after `project:` in `component`.
- `getMeasures(project, metrics[])` returns a `Record<string, string>`.
- `getPullRequestGate(project, prNumber)` returns `{ status: "OK" | "ERROR" | "NONE", conditions }`.
- `getPullRequestAnalysis(project, prNumber)` reads the PR list and returns `{ gateStatus, commitSha, analysisDate } | undefined`, so the verifier can confirm the gate belongs to the exact head commit.
- `showRule(ruleKey, organization)` returns `{ key, name, htmlDesc }` (trim long descriptions to 4000 chars).
- Retries: on HTTP 429 or 5xx retry up to 4 times with exponential backoff (injectable sleep for tests). On 401/403 throw a clear error saying a `SONAR_TOKEN` may be needed.

## Tests (`test/sonar.test.ts`)

Use the fixtures with a fake fetch. Cover: pagination joins both pages and the total matches; type/severity filtering; filePath parsing; PR gate OK / ERROR / NONE; `getPullRequestAnalysis` returns the commit sha from `pr-list.json`; 429 then 200 succeeds after a retry; 403 gives the token hint; the token header is sent only when a token is set.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `feat(sonar): REST client with real fixtures (P03)`. Do not push. Report the three results and how many issues the fixtures contain.

