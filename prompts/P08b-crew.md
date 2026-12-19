# P08b — The crew: Omega agents with handoffs, budget, and the night loop

Follow `AGENTS.md`. Read `docs/SPEC.md` section 4 (agents table) and the Omega facts in section 0. Reuse everything in `src/`.

## Roles

| Agent | Kind | Job |
|---|---|---|
| **Scout** | code (no model) | `searchIssues` for each target with the target's `issue_filter`; drop `refuse_paths` (record them as REFUSED with reason `refuse_paths`); compute `issueKey` with the base blob sha; create QUEUED records for new keys only (existing keys are left as they are). |
| **Triage** | Omega agent, model `claude-haiku-5-5` | For each QUEUED issue, read rule, message, file path, a 40-line code excerpt around the line, and the target's verify items. Then hand off with the `omega_handoff` tool to one of: `fixer` (safe to try), `needs_human` (declared with `handoffPolicies: [{ toAgentId: "needs_human", requireApproval: true, purpose: "change needs a human decision" }]`, so it is blocked unattended and the issue becomes REFUSED with the agent's reason), or `skip` (not worth a change, e.g. a false positive; REFUSED with reason). Use `agent({ id, name, instructions, model, handoffs, handoffPolicies })`, `createOmega({ providers, agents })` and `app.run("triage", input, { maxHandoffs: 1 })`. Read `metadata.handoffChain` / `metadata.handoffBlocked`. |
| **Planner** | code | Order the triaged `fixer` issues: `priority_rules` first, then fewer verify items touched, then MAJOR before CRITICAL, then by file (to avoid conflicts). |
| **Fixer + Verifier** | the P08a workflow | `runIssue` per issue, one at a time. |
| **MorningReporter** | P10 (later) | — |

Check in `node_modules/@future-agi/omega-core/dist/index.d.ts` how to register an Anthropic model provider for `createOmega` and `runAgent` (look for an Anthropic or chat-completions model factory and how it reads `ANTHROPIC_API_KEY` or a stored `omega login` credential). Make the provider injectable and add a fake provider for tests. The real provider is only used by `npm run crew`.

## Budget

`createSpendBudgetLedger({ id: "night", policy: { maxRunUsd: config.budget_usd, priceTable } })` + `createSpendBudgetedModelProvider(model, ledger)` for Triage. Tirion's own spend (`usdMicros` from each `runTirion`) is added to a running total in the ledger events. Before each issue, check `omegaSpend + tirionSpend < budget_usd`. When the budget is exhausted, stop picking new issues, finish the one in flight, and write a `budget_exhausted` ledger event.

## `src/crew.ts` and `npm run crew`

`npm run crew -- --config proofshift.yml --hours 7 [--target timber] [--max-issues N] [--dry-run]`:

1. On start: `sweepOnStartup()`, then `reconcileAll` (log each decision, "skipped (already done, verified on remote)" for finished ones), and continue any unfinished issue first.
2. Loop until the deadline, the budget or the backlog runs out: Scout (every 30 minutes, or when the queue is empty) → Triage the new QUEUED ones → Planner → `runIssue` for the next issue.
3. Every ledger event is also printed as one readable log line: `2026-12-22T23:41:07+07:00 [fixer] a1b2c3d4e5 S2871 source-scraper/src/report.ts:69 TIRION_RUNNING → LOCAL_VERIFIED (22s, $0.09)`.
4. SIGINT/SIGTERM: stop picking new work, write a `shutdown` event, exit. SIGKILL needs no handler: that is what reconcile is for.
5. `--dry-run` runs Scout + Triage (fake provider) + Planner and prints the plan without touching git or Tirion.

Replace the placeholder `crew` script in `package.json` with `tsx src/cli.ts crew`, where `src/cli.ts` is a small argument parser.

## Tests (`test/crew.test.ts`)

With fakes: Scout creates records only for new keys; refuse_paths become REFUSED; Triage's three routes (fixer / needs_human blocked → REFUSED / skip); Planner order; the budget stop; a startup with unfinished records reconciles them before new work; `--dry-run` makes no git or Tirion calls.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Then run `npm run crew -- --config proofshift.example.yml --target timber --dry-run`, with a fake Triage if no provider key is set. Commit with `feat(crew): Omega triage handoffs, planner, budget and night loop (P08b)`. Do not push. Report the results and what the dry run planned.

