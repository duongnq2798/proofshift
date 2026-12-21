# Developing ProofShift

This is for someone who wants to change ProofShift. The newcomer view is the [README](../README.md); how it works inside is [ARCHITECTURE.md](ARCHITECTURE.md).

## Setup and checks

You need Node >= 22.18 (`engines` in `package.json`).

```sh
npm install
npm test            # vitest run
npm run lint        # eslint .
npm run typecheck   # tsc --noEmit
```

Other scripts in `package.json`:

| Script | What it does |
| --- | --- |
| `npm run build` | `tsc`, to `dist/` (git-ignored). |
| `npm run crew -- ...` | `tsx src/cli.ts crew`: the crew, `requeue` and `note`. |
| `npm run plug-test -- ...` | The pull-the-plug test (`scripts/plug-test.ts`). |
| `npm run report -- ...` | The morning report (`scripts/report.ts`). |
| `npm run report:sample` | Builds `docs/sample-morning-report.md` and `.html` from the test data in `test/fixtures/report-fixture.ts`. The banner says it is made up. |

CI (`.github/workflows/ci.yml`) runs `npm ci --ignore-scripts`, `npm test`, `npm run lint` and `npm run typecheck` on every push and pull request. Every module in `src/` has unit tests in `test/`.

Conventions: TypeScript ESM, small functions, cognitive complexity under 15. Import Omega only from `@future-agi/omega-core`, `@future-agi/omega-sdk` and `@future-agi/omega-memory`, never from the `@omega/*` scope. No secrets in code or tests: variable names go in `.env.example`, values stay in `.env` (git-ignored).

## Fixture mode

`npm run plug-test -- --fixture` exercises the crash and resume logic with a fake SonarQube, a fake GitHub and a fake Tirion, so no network, token or model is needed:

```sh
npm run plug-test -- --config proofshift.yml --fixture --issues 3
npm run plug-test -- --config proofshift.yml --fixture --at PR_OPEN
```

What each file does:

- `scripts/plug-test.ts`: the harness. It starts the crew, kills its process group with SIGKILL when an issue enters the chosen state, restarts the same command, and judges the result.
- `scripts/fixture-crew.ts`: the real crew (`crewCommand`), wired to the fixture's fakes. It runs with the fixture directory as its working directory.
- `src/plug-fixture.ts`: the throwaway git repo with a bare "remote", `FakeSonar` (answers like SonarQube, with a passing gate a little after a PR opens) and `FakeGitHub` (PRs kept in a JSON file, so they survive a SIGKILL like real PRs do).
- `scripts/fake-tirion.mjs`: a stand-in for the `tirion` command. It reads the task from stdin, waits so a kill can land mid-fix, adds a compare function to the `sort()` call, writes a result file, and exits if the crew that started it is gone.
- `src/plug-args.ts`: the flags (`--config`, `--target`, `--issues`, `--at TIRION_RUNNING|LOCAL_VERIFIED|PR_OPEN|SONAR_PENDING`, `--seed`, `--triage`, `--hours`, `--fixture`, `--keep`). `--keep` keeps the fixture directory and logs after a passing fixture run.
- `src/plug-probe.ts`: takes a snapshot of branches, PRs and trailer commits.
- `src/plug-verdict.ts`: the four checks (no duplicate work, resumed and not restarted, ledger intact, every issue finished).
- `src/plug-report.ts`: the Markdown report.

A fixture run writes `docs/evidence/plug-test-fixture-<date>-<time>.md`. A real run (no `--fixture`) writes `runs/<date>/plug-test-<time>.md`. `runs/` holds real runs only, so keep fixture records out of it. The fixture checks the crash and resume logic, not the integrations.

## The modules of `src/`

Six layers, as in the component diagram, plus the plug-test support. One line per file.

**1. Commands**

- `cli.ts`: the entry point. Parses `crew` flags, loads `.env`, installs the SIGINT/SIGTERM handlers, and dispatches `requeue` and `note`.
- `config.ts`: the zod schema of `proofshift.yml`, `loadConfig`, `isRefusedPath`, severity ranking.
- `requeue.ts`: `crew requeue`, the operator's way out of `REFUSED`.
- `note.ts`: `crew note`, which appends an operator note to the ledger of the night it is about.
- `index.ts`: exports `VERSION`.

**2. Crew loop**

- `crew.ts`: the night: preflight, startup, scout, triage, the loop, stop reasons, the dry run.
- `crew-wiring.ts`: builds the real dependencies (stores, ledger, budget, Triage provider, one runtime per target).
- `crew-context.ts`: what the fix step needs about an issue: the issue and rule from SonarQube, the package, and the allowed paths.
- `planner.ts`: the order the fixer takes issues in.
- `state.ts`: the states, allowed transitions, `transition`, `requeue`, and the retry rule `nextAfterFailure`.
- `reconcile.ts`: compares a saved record with git, GitHub and SonarQube and decides what to do next.
- `retire.ts`: ends a record as `REFUSED` with a reason and closes its PR (superseded, resolved upstream, file gone, conflicts with `main`).
- `memory-store.ts`: the record-store interface and an in-memory store for `--dry-run`.
- `worktree-path.ts`: where clones, worktrees and the Tirion sandbox root live for a target.

**3. Roles**

- `scout.ts`: reads the backlog, computes keys, writes records, supersedes older records, checks one live record per issue.
- `triage.ts`: the Omega Triage app (`createOmega`, `agent`, handoffs, approval policy), the Anthropic provider, and the triage-decision store.
- `triage-rules.ts`: the rule-based provider for `--triage rules`.
- `workflow.ts`: the per-issue Omega workflow (`prepare → fix → verify → pr → gate → merge`) and its checkpoint.
- `workflow-ops.ts`: the real git, GitHub, SonarQube and Tirion calls behind the workflow and reconcile.
- `workflow-text.ts`: the PR title and body, and the feedback text sent back to Tirion.
- `verify.ts`: the behavior gate: item selection, baselines, `no-regression`, broken-run detection.
- `setup.ts`: the per-worktree `setup` commands and their marker.

**4. Tools and services**

- `tirion.ts`: builds the Tirion command, runs it under Omega's `SubagentSupervisor`, classifies the exit, reads the result file.
- `tirion-preflight.ts`: the `tirion --version` check before a run.
- `sonar.ts`: the SonarQube Web API client.
- `git.ts`: keys, branches, worktrees, trailers, the diff-scope check, rebase, push, and the `gh` pull-request commands.
- `retry.ts`: the network retry (2 s, 5 s, 10 s) and `describeError`, which shows an error's cause.
- `net.ts`: Node's connect attempt timeout (2 s, or `PROOFSHIFT_CONNECT_ATTEMPT_MS`).

**5. Records**

- `store.ts`: `CheckpointStore` (atomic JSON per issue) and `Ledger` (append-only JSONL).
- `crew-log.ts`: `CrewLedger` (writes the ledger, prints a log line, feeds the budget), date and duration helpers.
- `ledger-format.ts`: the `key=value` detail text of gate, complexity and measures events.
- `budget.ts`: the night's budget on top of Omega's spend ledger.

**6. Report**

- `report.ts`: the command: reads the inputs, builds the report, writes the files, optionally posts to Discord.
- `report-types.ts`: the report's input and document types, and the `unknown` value.
- `report-document.ts`: builds the document: headline, the six sections.
- `report-ledger.ts`: reads runs, spend, waits and errors out of the ledger.
- `report-issues.ts`: one issue as the checkpoint and the ledger tell it.
- `report-outcomes.ts`: one final outcome per Sonar issue (fixed, refused, still open, resolved upstream).
- `report-closure.ts`: what each merge did for its Sonar issue (fixed, did not close it, redundant, unknown).
- `report-as-of.ts`: reads the backlog as of the end of the report's day.
- `report-sonar.ts`: the live SonarQube and GitHub reads the report makes.
- `report-measures.ts`: the before and after measures and the A to E ratings.
- `report-gate.ts`: the base branch gate before and after, and when it went red.
- `report-format.ts`: time and money formatting.
- `report-markdown.ts`: draws the document as Markdown.
- `report-html.ts`: draws the same document as HTML.

**Plug-test support**

- `plug-args.ts`, `plug-fixture.ts`, `plug-probe.ts`, `plug-report.ts`, `plug-verdict.ts`: see [Fixture mode](#fixture-mode).

## Every `crew` flag

```text
crew [--config proofshift.yml] [--hours 7] [--target <name>] [--max-issues N] [--dry-run] [--verify-all] [--triage model|rules] [--stay]
crew requeue <key> [<key>...] --reason "<text>" [--retriage]
crew note --about <ISO time> "<text>"
```

| Flag | Meaning |
| --- | --- |
| `--config` | The config file. Default `proofshift.yml` in the working directory. |
| `--hours` | How long the shift lasts. A positive number, default 7. |
| `--target` | Work on one target only (by its `name`). Default: all targets. |
| `--max-issues` | Stop after this many issues have run. |
| `--dry-run` | Scout, Triage and the planner only. Prints the plan and the refusals, and touches neither git nor Tirion. Records live in memory. |
| `--verify-all` | The behavior gate runs every `verify_cpu` item, not only those the diff touches. |
| `--triage` | `model` (default, needs `ANTHROPIC_API_KEY`) or `rules`. |
| `--stay` | Stay on shift until `--hours` is up. When the backlog is empty, wait for the next scout (every 30 minutes) instead of ending the run, because merges and new commits can bring new issues overnight. The waits are logged (`idle`, `idle_end`), and the morning report separates them from work time (`shift 6h31m, of which 3h12m working (49%), 3h19m idle`). |

Other behavior of the crew command:

- **The Tirion preflight.** The crew checks that `tirion --version` runs before it starts (30 s timeout). If it does not, nothing is changed and the command exits with an error.
- **Signals.** The first SIGINT or SIGTERM stops new work and lets the issue in flight finish. A second one exits with code 130, and reconcile picks the issue up on the next start.
- **`.env`.** The crew loads `.env` from the working directory when it exists. `PROOFSHIFT_CONNECT_ATTEMPT_MS` can live there too.
- **`requeue`** moves `REFUSED` issues back to `QUEUED` with the attempt at 0. It reads `proofshift.yml` from the project root to find a target's `worktree_dir`. `--retriage` lets Triage decide again.
- **`report`** (`npm run report -- [--date YYYY-MM-DD] [--discord-webhook-env NAME] [--config proofshift.yml]`) writes `runs/<date>/morning-report.md` and `.html`. `NAME` is the name of an environment variable that holds the webhook URL, never the URL itself. Regenerating a report needs the machine that ran the crew: the report reads the checkpoints in `.proofshift/checkpoints/`, which is git-ignored, so a fresh clone does not have them and the headline numbers come out different (for 2026-12-21: "unknown Sonar issues closed", 74 refused instead of 69, 15 resolved upstream instead of 3). The committed report is the record.

## Every config key

The schema is in `src/config.ts`; [`proofshift.example.yml`](../proofshift.example.yml) and [`proofshift.yml`](../proofshift.yml) show it in use.

Top level:

| Key | Default | Meaning |
| --- | --- | --- |
| `budget_usd` | 15 | The ceiling for the whole night, across all targets. |
| `max_retries_per_issue` | 2 | Tirion rounds per issue, from 0 to 5. A failed gate counts one attempt: with 2, the issue is retried once and the second failure refuses it. |
| `pacing.sonar_poll_seconds` | 30 | How often to ask SonarQube for an analysis. |
| `pacing.sonar_timeout_minutes` | 20 | How long to wait for an analysis before giving up. |
| `targets` | required | At least one target; names must be unique. |

Per target:

| Key | Default | Meaning |
| --- | --- | --- |
| `name` | required | A slug: lowercase letters, digits and dashes. Used for `--target` and for folder names. |
| `repo` | required | `owner/name` on GitHub. |
| `sonar_project` | required | The SonarQube Cloud project key, usually `<organization>_<repository>`. |
| `base_branch` | `main` | The branch PRs merge into. |
| `workdir` | `.proofshift/repos/<name>` | Where the clone of the repo lives. A relative path is under the project root. |
| `worktree_dir` | `.proofshift/worktrees/<name>` | Where this target's worktrees live, as `<worktree_dir>/<key>`. Use it when a repo's tools behave differently under a dot-directory or under another project's ESLint config (Express's `sendFile` refuses dot segments, and its ESLint 8 finds our flat config). It must not be inside the target's own clone. Each target's Tirion sandbox covers its worktrees. |
| `setup` | none | Commands run once in a fresh worktree (for example `npm ci`). They run again if the list changes. |
| `fixer_test` | `npm --prefix <pkg> test` | A plain command that replaces the one check Tirion may run, for tests its sandbox cannot run. It must be plain text: Tirion runs with `fail-on-ask`, which refuses `$(...)` and other substitution. The behavior gate still runs everything. |
| `verify_cpu` | required, at least one | The behavior gate. See below. |
| `verify_e2e_optional` | none | Accepted by the schema in the same format as `verify_cpu`. No module reads it yet. |
| `refuse_paths` | none | Globs of files the crew never touches. |
| `issue_filter.types` | all three | `CODE_SMELL`, `BUG`, `VULNERABILITY`. |
| `issue_filter.max_severity` | `CRITICAL` | The highest severity to take, from `INFO` to `BLOCKER`. |
| `issue_filter.priority_rules` | none | Rule keys that run first, in this order. |

## How to add a target

1. **Prepare the repo.** Use a fork you own. It needs SonarQube Cloud analysis of the base branch and of pull requests (automatic analysis or CI analysis). Make sure `gh` is logged in with a token that can push and merge there.
2. **Add the target to `proofshift.yml`.** Start from the minimal block in the README:

   ```yaml
   targets:
     - name: myrepo
       repo: OWNER/myrepo
       sonar_project: OWNER_myrepo
       base_branch: main
       setup: ["npm ci --ignore-scripts --no-audit --no-fund"]
       verify_cpu: ["npm run lint", "npm run typecheck", "npm test"]
       refuse_paths: [".github/workflows/**", "package-lock.json"]
       issue_filter:
         types: [CODE_SMELL, BUG]
         max_severity: CRITICAL
         priority_rules: ["typescript:S2871"]
   ```

3. **Choose the `verify_cpu` items.** Each is a shell command or an object `{ cmd, mode, cwd }`.
   - `mode: pass` (the default) needs the command to pass.
   - `mode: no-regression` runs the command on the base commit once, saves the set of defects it prints, and fails the change only if it adds one. Use it for a check that already fails on the base.
   - `cwd`, a leading `cd <dir> &&` or `--prefix <dir>` ties an item to a package: it runs only when the diff touches that package. Items with no package always run.
   - `{{workspace}}` in a command is replaced by the package directory of the issue's file.
4. **Choose `refuse_paths`** for what a human must own: CI files, lockfiles, secrets, generated code.
5. **Dry run first**, so nothing touches git or Tirion:

   ```sh
   npm run crew -- --config proofshift.yml --target myrepo --dry-run --triage rules
   ```

   Check the plan and the refusals. Run the `verify_cpu` commands by hand once on a fresh clone: a command that crashes in a fresh worktree would refuse every issue (this happened on Timber, see the "config" row in the README's table of failures).
6. **Then a short real run:** `--max-issues 3 --triage rules`, and read the morning report.

## How changes are made here

Source changes are written as a prompt and built with Tirion.

1. Write a prompt in `prompts/` (for example `prompts/P13g-something.md`): the goal, the files it may touch, the checks.
2. Build it: `tirion --prompt @prompts/<file>.md`.
3. Check `npm test`, `npm run lint` and `npm run typecheck`.
4. Commit, with a terse message that names the functional change.

Do not edit `runs/`: it holds the real nights' ledgers and reports.

## Diagrams

The six diagrams are in `docs/diagrams/`. How they are made and how to update one (edit the `.html` source, run both checks, export both formats, commit the three files together) is in [`diagrams/README.md`](diagrams/README.md).
