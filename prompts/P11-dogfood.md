# P11 — Make the crew runnable for real, and point it at itself (dogfood)

Follow `AGENTS.md`. The next step after this task is a **real** run of `npm run crew` against this very repo (`duongnq2798/proofshift`, SonarQube project `duongnq2798_proofshift`, 12 open issues). Fix the three gaps below so that run can work unattended.

## 1. Per-target `setup` commands

A fresh issue worktree has no `node_modules`, so `verify_cpu` fails. Add an optional `setup: string[]` to the target schema in `src/config.ts`, for example `["npm ci --ignore-scripts --no-audit --no-fund"]`. Run it in the workflow's `prepare` step, right after `ensureWorktree`, with the same runner and timeout as verify. Keep it idempotent: write a marker `.proofshift-setup.json` in the worktree with the base sha and a hash of the commands, and skip setup when the marker matches. Add the marker to the worktree's `.git/info/exclude`, never to a tracked file, so it can never end up in a diff or a commit. A setup failure is a `REFUSED` with reason `setup failed: <cmd>` and the output tail in the ledger. Also make sure the diff-scope check and `changedFiles` ignore `node_modules/` and the marker.

## 2. `--triage model|rules`

There is no `ANTHROPIC_API_KEY` on this machine yet. Add `--triage <mode>` to `crew`:

- `model` (default): today's Omega agent on `claude-haiku-5-5`. If no key is set, exit with a clear error that mentions `--triage rules`.
- `rules`: the **same** Omega Triage agent, the same handoffs and the same `needs_human` approval policy, driven by a deterministic, documented rule provider instead of a model. It sends to `needs_human` anything that touches auth, crypto, CI, deployment or a `refuse_paths`-adjacent file, plus `typescript:S4036` (PATH) unless the file is under `test/` or `scripts/`, plus any `VULNERABILITY` above MAJOR. It sends known mechanical rules to `fixer` (`typescript:S2871`, `S8786`, `S2310`, `S7737`, `S5145`, and every other `CODE_SMELL`). Everything else goes to `fixer` with the reason "no rule matched; default to trying".

Every triage ledger event records `mode: "model" | "rules"`. The Morning Report's receipt shows the triage mode honestly ("Triage: rule-based, no model key on this machine"). Never present a rules decision as a model decision.

## 3. A real `proofshift.yml` (committed, no secrets)

Create `proofshift.yml` with two targets:

```yaml
budget_usd: 6
max_retries_per_issue: 2
pacing: { sonar_poll_seconds: 20, sonar_timeout_minutes: 20 }
targets:
  - name: proofshift            # dogfood: the crew cleans its own repo
    repo: duongnq2798/proofshift
    sonar_project: duongnq2798_proofshift
    base_branch: main
    setup: ["npm ci --ignore-scripts --no-audit --no-fund"]
    verify_cpu: ["npm run lint", "npm run typecheck", "npm test"]
    refuse_paths: [".github/workflows/**", "**/*.secret*", ".env*", "package-lock.json"]
    issue_filter: { types: [CODE_SMELL, BUG, VULNERABILITY], max_severity: CRITICAL, priority_rules: ["typescript:S2871", "typescript:S8786"] }
  - name: timber
    # copy the timber target from proofshift.example.yml and add:
    setup: ["npm ci --ignore-scripts --no-audit --no-fund", "cd model-builder && npm ci --ignore-scripts --no-audit --no-fund", "cd orchestrator && npm ci --ignore-scripts --no-audit --no-fund"]
```

Keep the `express-svc` example only in `proofshift.example.yml`.

## 4. Housekeeping

- `runs/2026-12-19/` contains a plug-test report from **fixture mode**. Move it to `docs/evidence/plug-test-fixture-2026-12-19.md`, keeping its "fixture mode uses fakes" header. `runs/` is reserved for real runs.
- Make sure `.proofshift/` stays git-ignored, and that nothing under `runs/` is ignored.

## Tests

- `setup` runs once, then is skipped while the marker matches, and a failure becomes REFUSED.
- The marker and `node_modules/` never show up in `changedFiles`.
- `--triage rules` routes S2871 to `fixer` and S4036 in `src/verify.ts` to `needs_human`, and its handoff to `needs_human` is blocked by the approval policy.
- `--triage model` with no key exits with the error message.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`, then `npm run crew -- --config proofshift.yml --target proofshift --triage rules --dry-run` (no git, no Tirion). Include the plan it prints in your answer. Commit with `feat(crew): per-target setup, rule-based triage mode and dogfood config (P11)`. Do not push.

