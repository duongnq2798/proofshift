# ProofShift architecture

This is the technical companion to the [README](../README.md). Every claim names the file in `src/` that makes it true. For how to work on the code, see [DEVELOPMENT.md](DEVELOPMENT.md).

## Overview

ProofShift is one Node process on one machine, plus the `tirion` command-line tool it starts. There is no server and no database. State lives in JSON files and an append-only JSONL ledger (see [Data stores](#data-stores)). The six diagrams below are described in [`diagrams/README.md`](diagrams/README.md).

![ProofShift system architecture](diagrams/system-architecture.png)

*The whole system: SonarQube Cloud and GitHub on the outside, the crew's four roles and Tirion in the middle, the ledger and the morning report on the right.*

![How one issue travels](diagrams/issue-flow.png)

*One issue's decisions: triage, Tirion's fix, the behavior gate, the PR, the Sonar PR gate, a retry, or a refusal with a reason.*

![One fix, start to merge](diagrams/sequence-one-fix.png)

*The same journey in time order, as calls between the crew, its checkpoint and ledger, Tirion, GitHub and SonarQube Cloud.*

![One issue's lifecycle](diagrams/issue-lifecycle.png)

*The per-issue state machine of `src/state.ts`: one retry after a failed gate, refusal after the second failure, the operator's `requeue`, and what a crash does.*

![Where the report's numbers come from](diagrams/data-flow.png)

*Where the morning report's numbers come from: the checkpoints, the append-only ledger, and a live re-check of SonarQube and GitHub.*

![Modules and the Omega piece each layer uses](diagrams/component-architecture.png)

*The modules in `src/`, grouped in six layers, and the Omega piece each layer uses.*

The flowchart below is the same flow as text. It has one more box than the picture: the planner, which orders the queue.

```mermaid
flowchart TD
    S["Scout: open Sonar issues, one record per issue"] --> T["Triage: Omega agent with handoffs"]
    T -->|fixer| P["Planner: order the queue"]
    T -->|needs_human or skip| R["REFUSED with a reason"]
    P --> A["prepare: worktree on the current main"]
    A --> F["fix: tirion --prompt"]
    F --> V["verify: verify_cpu behavior gate"]
    V -->|fail, retries left| F
    V -->|retries exhausted| R
    V -->|pass| PR["pr: push branch, open PR"]
    PR --> G["gate: SonarQube PR quality gate"]
    G -->|fail, retries left| F
    G -->|fail, retries exhausted| R
    G -->|OK| M["merge: squash, pinned to the verified head"]
    M --> REP["Morning Report"]
    R --> REP
```

## The crew loop

`crewCommand` in `src/cli.ts` parses the flags, loads `.env` and the config, builds the dependencies (`createCrewDeps` in `src/crew-wiring.ts`) and calls `runCrew` in `src/crew.ts`. The order of a run (`Crew.run`) is:

1. **Preflight.** `checkTirionRunnable` (`src/tirion-preflight.ts`) runs `tirion --version` (30 s timeout). If it fails, the crew logs `preflight`, does nothing else and the CLI exits with an error. No scout, triage, worktree or record change happens.
2. **Startup.** `sweepStaleSessions` on the Omega supervisor (`sweepOnStartup` in `src/tirion.ts`), logged as `sweep`. Then `reconcileAll` (`src/reconcile.ts`) compares every saved record with reality and logs one `reconcile` line per record. At start-up reconcile only logs its decisions. The actions run inside each workflow step (see [Crash safety](#crash-safety)).
3. **`measures_start`.** For every target, the project measures and the base branch gate are read and logged. A Sonar failure is logged as an `error` and is never fatal.
4. **Scout.** `runScout` (`src/scout.ts`) for every target.
5. **Unfinished issues first.** Records a crash left half-way (any state except `QUEUED`) run before any new work, whatever the budget says (`unfinishedFirst`).
6. **Triage** of every `QUEUED` record that has no saved decision (`triageQueued`), in plan order, so a budget that runs out mid-way has triaged the most wanted issues first.
7. **The loop.** Until a stop reason fires: `pickNext`, then `runOne` (which calls `runIssue` in `src/workflow.ts`). `pickNext` scouts and triages again when the 30-minute interval (`SCOUT_INTERVAL_MS`) is due, resumes unfinished records, and takes the first issue of the plan (`planAll` in `src/planner.ts`). With an empty plan it scouts once more before it gives up. With `--stay` an empty backlog idles until the next scout (`idle`, `idle_end`) instead of ending the run.
8. **`measures_end`**, then `finished` (or `shutdown` after a signal) with the stop reason and the number of issues run.

**Stop reasons** (`StopReason`, checked in this order by `stopReason`): `signal`, `infrastructure` (Tirion could not be started in the middle of the night), `deadline` (`--hours`), `max-issues`, `budget`. The loop also ends with `backlog-empty` when there is nothing to do and `--stay` is off. `preflight` and `dry-run` are the other two.

**`MAX_FAILURES_PER_ISSUE`** is 2 and lives in memory, per process (`src/crew.ts`). An issue whose workflow fails twice in one night is left for the next start, so one bad issue cannot stall the loop.

**The planner** (`src/planner.ts`) orders the issues Triage sent to the fixer: `priority_rules` first, then the fewest `verify_cpu` items touched, then MAJOR before CRITICAL, then by file and line, so neighbours in one file run one after another. The crew runs one issue at a time.

**Scout** (`src/scout.ts`) waits until SonarQube has analysed the current tip of the base branch (`waitForAnalysis`, polling `getLatestAnalysisRevision`), so it never reads a stale analysis. If the wait times out, the scan is deferred. It reads the open issues (`searchIssues`) that match `issue_filter`, computes the key of each (`issueKey` in `src/git.ts`), and writes a `QUEUED` record for each new key. A file in `refuse_paths` is written as `REFUSED` in one step, so it is never visible as `QUEUED`. A new key for an issue retires its older unfinished records (`supersedeBy`, `src/retire.ts`), and `assertOneLivePerIssue` checks the invariant at the end of every scan.

## The Omega pieces

Omega is `@future-agi/omega-core` 1.5.0. Only Triage is built from Omega agents. Scout, Fixer and Verifier are roles: names for parts of the code and labels on ledger events. In plain words: a crew of four roles, where Triage is a set of Omega agents and the other three are steps of one Omega workflow.

| Piece | Omega API | File |
| --- | --- | --- |
| Triage | `createOmega` and `agent`. The `triage` agent must call `omega_handoff` once, to `fixer`, `needs_human` or `skip` (`maxHandoffs: 1`). The three targets are agents on Omega's free `echo` model, so a hop costs nothing. | `src/triage.ts` (`createTriageApp`, `createTriager`) |
| Approval policy | A `handoffPolicies` entry for `needs_human` with `requireApproval: true`. Nobody approves overnight, so the handoff stays blocked and the issue is refused. | `src/triage.ts` (`createTriageApp`, `decisionFromOutput`) |
| The per-issue steps | One workflow built with `defineWorkflow`, `toolStep`, `tool` and `outputStep`, run by `AgentWorkflowRunner` on an `OmegaRuntime` with a `ToolRegistry`. Steps: `prepare → fix → verify → pr → gate → merge`. No step calls a model. | `src/workflow.ts` (`buildIssueWorkflow`, `runIssue`) |
| The workflow checkpoint | The runner's `workflow.checkpointed` event is written to `.proofshift/checkpoints/<key>.omega.json` (atomic write). A checkpoint with a next step, or a failed one, is resumed with `runner.resume`; a finished one starts fresh. The journal is off, because tool steps re-run on resume by design. | `src/workflow.ts` (`loadOmegaCheckpoint`, `runIssue`) |
| Tirion's supervisor | `SubagentSupervisor` with `createShellSubagentProfile`, `LocalSandbox` and `FileSubagentSessionStore` (`.proofshift/subagents.json`). `sweepStaleSessions` runs at start. | `src/tirion.ts` (`runTirion`, `createTirionDeps`, `sweepOnStartup`) |
| The budget | `createSpendBudgetLedger` and `createSpendBudgetedModelProvider`, which meter Triage. | `src/budget.ts` (`Budget`) |

Rule-based Triage (`--triage rules`, `src/triage-rules.ts`) replaces only the model: a deterministic provider (`createDeterministicProvider`) calls `omega_handoff` with the route the rules choose. The agents, the handoffs and the approval policy are the same, and every triage event in the ledger says `mode=rules` or `mode=model`.

**The Triage input** (`buildTriageInput`): the rule, severity, type, target, message, file and line, about 40 numbered lines of code around the issue (`excerptAround`), and the list of behavior checks. Anything unclear in the Omega output is a refusal, never a fix: a blocked handoff becomes `needs_human`, and no handoff at all becomes `skip` (`decisionFromOutput`). Only `fixer` decisions are saved (`FileTriageStore`), so a restart does not pay for Triage twice.

**The rules** (`decideByRules`, first match wins): `needs_human` for auth, crypto, CI or deployment areas; `needs_human` for a file in `refuse_paths` or in the directory a `refuse_paths` glob names; `needs_human` for `typescript:S4036` outside `test/` and `scripts/`; `needs_human` for a VULNERABILITY above MAJOR; `fixer` for the mechanical rules (`S2871`, `S8786`, `S2310`, `S7737`, `S5145`) and every CODE_SMELL; `fixer` for everything else.

## The per-step workflow

`IssueRun` in `src/workflow.ts` holds the six steps as methods. Each step calls the earlier ones first (`ensureFixed`, `ensureVerified`, `ensurePr`, `ensureGate`, `finish`), looks at the issue record and at reality before it acts, and is safe to run twice. The runner writes an Omega checkpoint after every step, and `move` saves the record and appends a `transition` event on every state change.

**prepare.**
- `syncWithReality` runs `reconcile` and applies the decisions that end an issue (`markMerged`, `refuse`).
- `stillOpen` asks SonarQube whether the issue is still open. If not, the record is retired as "resolved upstream" (`src/retire.ts`).
- For a `QUEUED` record, `startFromTip` fetches the base branch. If `main` moved before work started, the base becomes the tip and the key stays. If the file is gone at the tip, the record is retired.
- `ensureWorktree` (`src/git.ts`) builds the worktree, then the target's `setup` commands run once (`src/setup.ts`, skipped while a marker with the hash of the commands matches). A failed `setup` refuses the issue. A `setup` cut short by a signal halts the run and leaves the record as it is.
- The record moves to `WORKTREE_READY`.

**fix.**
- The state moves to `TIRION_RUNNING` (attempt N+1). If a commit for this attempt already exists (`findAttemptCommit`, by trailer), Tirion is not run again.
- The task text (`buildFixPrompt` in `src/tirion.ts`) names the rule and its description (cut at 1200 characters), the location and message, the files Tirion may change, the one command it may run to check its work (`fixer_test`, or `npm --prefix <pkg> test`), and the rules: change nothing else, do not commit. It ends with a request for a JSON block (`changed_files`, `summary`, `behavior_risk`). After a failed attempt the feedback is added (`withFeedback`).
- The full command line (`buildTirionArgs`):

  ```text
  tirion --prompt "Do the task given on stdin." --cd <worktree> --session-id ps-<key> --resume-existing \
    --build-provider-profile anthropic --build-base-model claude-sonnet-5-5 \
    --format result-json --result-file <file> --prompt-permission-mode fail-on-ask \
    --timeout 900 --max-model-requests 40
  ```

  The task text goes on stdin. The session id is chosen by us (`ps-<key>`), so after a crash the same command re-enters the same Tirion session. The profile is `anthropic` and the model is `claude-sonnet-5-5`; the `TIRION_BUILD_*` variables are passed to Tirion too. The supervisor timeout is the Tirion timeout plus 60 s. `--timeout` and `--max-model-requests` cap one run. `--result-file` gives us the cost (`estimated_usd_micros`) and Tirion's summary; if Tirion leaves no file, the cost is recorded as unknown, not zero. Tirion gets only the allowed environment variables (`TIRION_BUILD_*`, `TIRION_VORTEX_*`, `HOME`, `PATH`, `TIRION_HOME`).
- **Free reruns.** Exit 75 (`retryable`) or an unknown session (exit 3) is run again, up to 3 times (`MAX_FREE_RERUNS`), and does not count. An unknown session resets the worktree first. A run cut short by a signal (`interrupted`) throws, and the step resumes later.
- **A run that never started is not an attempt.** If Tirion exits within 10 s, leaves no result file and the runner or shell says it could not start it (sandbox refusal, `ENOENT`, exit 127), the class is `not_started` (`notStartedDetail`). Nothing is charged, the record goes back to where it was, and the crew stops with `infrastructure`.
- **The diff is the evidence.** Whatever Tirion says about itself, any diff is committed (`commitWithTrailers`) and goes to the verifier. With no diff: on the first attempt, `refuseNoChange` waits for the analysis of the base tip and then retires the record as resolved upstream or refuses it ("Tirion made no changes"); later it counts as a failed attempt.
- `checkScope` compares the changed files with the allowed paths (`allowedPathsFor`: the file with the issue and the test files of its package). Anything outside refuses the issue.

**verify.** The behavior gate (`runVerify`, `src/verify.ts`) runs the `verify_cpu` items the diff touches, plus the items that belong to no package (lint, typecheck, `make` targets).
- Mode `pass` needs a pass.
- Mode `no-regression` runs the command on the base commit once (in a clean checkout with the worktree's dependencies linked), saves the set of defects as a baseline, and fails the head only if it adds a defect.
- A run that crashed because of the environment (`ERR_MODULE_NOT_FOUND`, `Cannot find package`, command not found, a timeout) is `broken` and never a regression. A broken run refuses the issue without a Tirion retry and without a counted attempt, and a broken baseline is never saved.
- A real failure saves the failing output as feedback, moves to `LOCAL_VERIFY_FAILED` and goes through `retryOrRefuse`.
- A command ended by SIGINT or SIGTERM is `interrupted`, not `failed`.
- After a rebase onto a moved base, the gate runs again (`reverifyIfPending`) with no Tirion call.

**pr.** `pushBranch` pushes `proofshift/<key>` (our own branches are overwritten with a lease pinned to the remote value just observed). `createPr` returns the existing PR for the branch, or creates one with `gh`. The record moves to `PR_OPEN` with the PR number and head sha.

**gate.**
- The record moves to `SONAR_PENDING`. `pollGate` polls `getPullRequestAnalysis` every `sonar_poll_seconds` until the analysis belongs to exactly our head commit and the gate is not `NONE`, or `sonar_timeout_minutes` pass (the issue is then refused with "SonarQube gate timed out").
- On `OK` the record moves to `GATE_PASSED`. The gate result and the file's cognitive complexity on the base and on the PR are logged as `gate` and `complexity` events.
- On `ERROR`, if the PR's base is not the tip of `main`, the branch is rebased and verified again before a Tirion round is spent (`rebaseIfBaseMoved`, at most 2 times per record, `MAX_STALE_BASE_REBASES`). Otherwise the failed conditions and the issues on the PR become feedback, the record moves to `GATE_FAILED`, and `retryOrRefuse` decides.

**merge.** `finish` makes at most 3 passes (`MAX_MERGE_PASSES`). Each pass runs the gate step, asks `reconcile` and, for `merge`, runs `checkBeforeMerge`: the Sonar issue must still be open, and the branch must be verified on the current tip of `main` with the gated head. If not, it rebases, verifies and gates again. Then `mergePr` runs `gh pr merge --squash --match-head-commit <verified head>`, and the record moves to `MERGED`.

## The state machine

States and transitions are in `ALLOWED_TRANSITIONS` in `src/state.ts`. `transition` is pure and throws `IllegalTransitionError` on anything else.

| From | To | What triggers it |
| --- | --- | --- |
| `QUEUED` | `WORKTREE_READY` | `prepare` built the worktree and ran `setup`. |
| `QUEUED` | `REFUSED` | `refuse_paths` (Scout), Triage route `needs_human` or `skip`, `setup` failed, the Sonar issue is gone or the file is gone at the tip, or the record was superseded. |
| `WORKTREE_READY` | `TIRION_RUNNING` | `fix` starts attempt N+1. |
| `WORKTREE_READY` | `REFUSED` | Retired before Tirion ran. |
| `TIRION_RUNNING` | `LOCAL_VERIFIED` | The behavior gate passed. |
| `TIRION_RUNNING` | `LOCAL_VERIFY_FAILED` | No diff after the first attempt, or the behavior gate failed. Counts one attempt. |
| `TIRION_RUNNING` | `REFUSED` | No change on the first attempt, an out-of-scope diff, a broken gate, or a retirement. |
| `TIRION_RUNNING` | `TIRION_RUNNING` | A resume after a crash (does not count). |
| `LOCAL_VERIFY_FAILED` | `TIRION_RUNNING` | `nextAfterFailure`: the attempt count is below `max_retries_per_issue`, so retry. |
| `LOCAL_VERIFY_FAILED` | `REFUSED` | Retries exhausted. |
| `LOCAL_VERIFIED` | `PR_OPEN` | The branch was pushed and the PR opened. |
| `LOCAL_VERIFIED` | `REFUSED` | The PR is not open (`PR #n is CLOSED`) or the record was retired. |
| `PR_OPEN` | `SONAR_PENDING` | Waiting for the quality gate. |
| `PR_OPEN` | `REFUSED` | Reconcile found the PR closed by someone, or missing. |
| `SONAR_PENDING` | `GATE_PASSED` | The gate for our head is `OK`. |
| `SONAR_PENDING` | `GATE_FAILED` | The gate for our head is `ERROR`. Counts one attempt. |
| `SONAR_PENDING` | `LOCAL_VERIFIED` | The gate failed on a stale base: the branch is rebased, not retried. |
| `SONAR_PENDING` | `SONAR_PENDING` | A resume after a crash. |
| `SONAR_PENDING` | `REFUSED` | The gate timed out, or the PR was closed. |
| `GATE_FAILED` | `TIRION_RUNNING` | A retry, with the gate's feedback. |
| `GATE_FAILED` | `REFUSED` | Retries exhausted. |
| `GATE_PASSED` | `MERGED` | `mergePr` merged the verified head. |
| `GATE_PASSED` | `LOCAL_VERIFIED` | The head or the base moved: push and gate again. |
| `GATE_PASSED` | `REFUSED` | The PR was closed, or the record was retired. |
| `MERGED` | none | Terminal. |
| `REFUSED` | none | Terminal for the workflow. |

**The one retry.** `countsAsAttempt` counts a failure only for `TIRION_RUNNING → LOCAL_VERIFY_FAILED` and `SONAR_PENDING → GATE_FAILED`; a resume never counts. `nextAfterFailure` retries while `attempt < max_retries_per_issue`. With the value 2, the first failed gate is attempt 1 and the issue is retried once. The second failure is attempt 2 and refuses the issue with "retries exhausted".

**`requeue` is the only way out of `REFUSED`.** `OPERATOR_TRANSITIONS` holds the one edge `REFUSED → QUEUED`, and `transition` never follows it. `crew requeue` (`src/requeue.ts`) checks every key first (one bad key changes nothing), resets the worktree to the record's base, deletes the Omega checkpoint, sets the attempt to 0, clears the PR and the refusal, and either saves a `fixer` decision or, with `--retriage`, deletes the saved decision so Triage decides again.

## Crash safety

The crew can be killed at any moment and must neither repeat work nor lose it.

- **The key.** `issueKey` (`src/git.ts`): `sha1("<sonarIssueKey>:<filePath>:<baseBlobSha>")`, first 10 hex characters. The same change on the same code always has the same key. `assertOneLivePerIssue` (`src/scout.ts`) adds one live record per Sonar issue on top of it, because a changed file gives a new key for the same issue.
- **Deterministic names.** Branch `proofshift/<key>` (`branchFor`), Tirion session `ps-<key>` (`src/scout.ts`), worktree `<worktreeRoot>/<key>` (`src/worktree-path.ts`).
- **Commit trailers.** Every fix commit carries `ProofShift-Key` and `ProofShift-Attempt`, plus `Sonar-Issue` and `Sonar-Rule` (`commitMessage` in `src/git.ts`). After a crash, a commit with the trailer proves Tirion already finished (`findCommitWithTrailer`).
- **Checkpoints.** One JSON record per issue in `.proofshift/checkpoints/<key>.json` (`CheckpointStore` in `src/store.ts`): the state, the attempt, the session id, the PR and the history. Each write is atomic: write `<key>.json.tmp`, fsync, rename over `<key>.json`, fsync the directory. The Omega workflow checkpoint is next to it (`<key>.omega.json`, written the same way by `writeJsonAtomic` in `src/workflow.ts`).
- **The ledger** `runs/<date>/ledger.jsonl` is append-only; each line is fsynced, and a torn last line is skipped on read and a new line is started (`Ledger` in `src/store.ts`).
- **Reconcile** (`src/reconcile.ts`) compares each saved record with git, GitHub and SonarQube and never changes the record. The real checks are in `src/workflow-ops.ts` (`createReconcileDeps`). At start-up the crew only logs the decisions. The actions run inside each workflow step: `syncWithReality` runs `reconcile` at the start of `prepare` and `fix`, and `finish` runs it before the merge.

| Saved state | What reconcile finds | Decision |
| --- | --- | --- |
| `QUEUED` | nothing started | `start` |
| `WORKTREE_READY` | worktree present at the base | `start` |
| `WORKTREE_READY` | worktree missing, or HEAD is not the base | `recreateWorktree` |
| `TIRION_RUNNING` | a commit with the trailer exists | `skipToVerify` (Tirion not rerun) |
| `TIRION_RUNNING` | no trailer commit, uncommitted changes | `resumeTirion` on the working tree, same session |
| `TIRION_RUNNING` | no trailer commit, clean worktree | `resumeTirion` in the same session |
| `TIRION_RUNNING` | no trailer commit and no worktree | `recreateWorktree`, then the same session id resumes |
| `LOCAL_VERIFIED` | a PR for the branch exists | `adoptPr` |
| `LOCAL_VERIFIED` | only the remote branch exists / neither exists | `openPr` (with or without a push) |
| `LOCAL_VERIFY_FAILED`, `GATE_FAILED` | failed earlier | `retryOrRefuse` |
| `PR_OPEN`, `SONAR_PENDING` | PR open | `pollGate` |
| `PR_OPEN`, `SONAR_PENDING` | PR merged | `markMerged` |
| `PR_OPEN`, `SONAR_PENDING` | PR closed by someone, or no PR found | `refuse` |
| `GATE_PASSED` | the PR is open, the head did not move and the Sonar gate belongs to the PR head and is `OK` | `merge` |
| `GATE_PASSED` | the head moved, or the gate belongs to another commit | `pollGate` |
| `GATE_PASSED` | PR merged / closed by someone | `markMerged` / `refuse` |
| `MERGED` | the PR really is merged | `skip` ("already done, verified on remote") |
| `MERGED` | no merged PR found | `pollGate`, with a warning |
| `REFUSED` | | `skip` |

**The pull-the-plug test** (`scripts/plug-test.ts`, `src/plug-*.ts`) is described in the README and in [DEVELOPMENT.md](DEVELOPMENT.md#fixture-mode).

## Data stores

Everything is a file. `.proofshift/` is git-ignored (`.gitignore`); `runs/` is committed on purpose and holds only real runs.

| Path | What it holds | Written by | Read by |
| --- | --- | --- | --- |
| `runs/<date>/ledger.jsonl` | Every event, one JSON line each, append-only | `Ledger` (`src/store.ts`) through `CrewLedger` (`src/crew-log.ts`); the crew, Scout and the workflow log through it; `crew note` and `crew requeue` write to it too | `src/report.ts` (the report), `src/crew-wiring.ts` (restores the day's spend), `src/plug-verdict.ts` (the plug-test verdict) |
| `.proofshift/checkpoints/<key>.json` | One issue record: state, attempt, session id, branch, PR, head, history | `CheckpointStore` (`src/store.ts`), on every transition (`src/workflow.ts`, `src/scout.ts`, `src/crew.ts`, `src/requeue.ts`) | the crew, `src/reconcile.ts`, `src/report.ts` (the records of the keys in that day's ledger) |
| `.proofshift/checkpoints/<key>.omega.json` | The Omega workflow checkpoint | `runIssue` through `writeJsonAtomic` (`src/workflow.ts`) | `runIssue`, to resume; deleted by `src/requeue.ts` |
| `.proofshift/triage/<key>.json` | The saved `fixer` decision (route and reason) | `FileTriageStore` (`src/triage.ts`); `src/requeue.ts` writes or deletes it | `src/crew.ts` (the plan) |
| `.proofshift/artifacts/<key>.json` | What a later step needs: Tirion's notes, the verify outcome, the feedback for the next attempt, the rebase counter | `patchArtifacts` (`src/workflow.ts`) | the workflow steps (the PR body, the next Tirion prompt) |
| `.proofshift/tirion/<key>.json` | Tirion's result file: final text, exit classification, cost | Tirion (`--result-file`) | `runTirion` (`src/tirion.ts`), which reads the cost and the summary |
| `.proofshift/subagents.json` | Omega's subagent session store | `FileSubagentSessionStore` (`src/tirion.ts`) | `SubagentSupervisor`, which sweeps stale sessions at start |
| `.proofshift/baselines/<baseSha>/<hash(cmd)>.json` | The defect set of a `no-regression` command on the base commit | `src/verify.ts` (a broken run is never saved) | `src/verify.ts` |
| `.proofshift/repos/<target>` and the worktrees | The clone of each target, and one worktree per issue (`.proofshift/worktrees/<target>/<key>`, or `<worktree_dir>/<key>`) | `src/crew-wiring.ts`, `src/git.ts` | git, Tirion, the behavior gate (`src/worktree-path.ts` builds the paths) |
| `runs/<date>/morning-report.md` and `.html` | The report | `writeReport` (`src/report.ts`) | you |

Files are written with a temp file, fsync and rename (`writeJsonAtomic`, `CheckpointStore.save`), so a reader sees the old content or the new one. A torn or missing file reads as "nothing saved".

## Integrations in detail

**SonarQube Cloud** (`SonarClient` in `src/sonar.ts`, base URL `https://sonarcloud.io`). A token, when set, is sent as a bearer header.

| Endpoint | Purpose |
| --- | --- |
| `/api/issues/search` | The backlog (open, confirmed or reopened issues of the allowed types and severities, paged by 500). With `pullRequest`, the issues on a PR for the feedback after a failed gate. With `issues=<key>`, the status, resolution and `closeDate` of one issue, for the report. |
| `/api/rules/show` | The rule name and description for Tirion's prompt. |
| `/api/qualitygates/project_status` | With `pullRequest`, the PR quality gate and its failed conditions. With `branch`, the base branch gate (logged with the measures, shown in the report). |
| `/api/project_pull_requests/list` | The commit a PR's analysis belongs to, and its gate status. The gate step waits for the analysis of exactly our head commit. |
| `/api/measures/component` | Project measures at the start and end of the night; with `pullRequest` or `branch`, the cognitive complexity of one file on the base and in the PR. |
| `/api/project_analyses/search` | The newest analysed revision of the base branch (Scout waits for the tip), and, for the report, every analysis with its date. |
| `/api/measures/search_history` | The `alert_status` history of a branch, so the report can say when the gate went red. |

A 429 or a 5xx is retried up to 4 times with a growing wait (500 ms times 2 to the power of the try). A network failure or a 502, 503 or 504 is retried up to 3 times, after 2 s, 5 s and 10 s (`withNetworkRetry` in `src/retry.ts`). Other 4xx answers are never retried; a 401 or 403 says a `SONAR_TOKEN` may be needed. Each retry is logged as a `warning` with the cause (`describeError` reads `error.cause`). `src/net.ts` raises Node's happy-eyeballs attempt timeout from 250 ms to 2 s (`PROOFSHIFT_CONNECT_ATTEMPT_MS` overrides it).

**GitHub through `gh`** (`src/git.ts`, run without a shell by `defaultRunner`; `retryingRunner` in `src/retry.ts` retries a network failure of `gh`).

| Command | Purpose |
| --- | --- |
| `gh repo clone <repo> <dir>` | The first clone of a target (`src/crew-wiring.ts`). |
| `gh pr list --repo <repo> --head <branch> --state open\|all --json ...` | Find the PR of a branch (`findPrByHead`, `findOpenPr`), which is how reconcile adopts a PR. |
| `gh pr create --repo <repo> --head <branch> --base <base> --title ... --body ...` | Open the PR; the title and body come from `src/workflow-text.ts`. |
| `gh pr close <n> --repo <repo> --comment ...` | Close a retired record's PR with the reason; the branch is kept. |
| `gh pr view <n> --repo <repo> --json state` | The state before and after a merge. |
| `gh pr view <n> --repo <repo> --json mergeCommit,changedFiles` | What the report needs of a merged PR. |
| `gh pr merge <n> --repo <repo> --squash --match-head-commit <sha>` | The merge, pinned to the verified head. |

**Git operations** (`src/git.ts`, `src/workflow-ops.ts`, `src/setup.ts`): `fetch origin <base>`, `rev-parse`, `show <sha>:<file>` (the code excerpt for Triage), `worktree add|list|prune|remove`, `reset --hard`, `merge-base`, `log --grep` on the trailers, `add -A`, `status --porcelain`, `commit` with trailers, `diff --name-only` and `ls-files --others` (the changed files), `ls-remote --heads`, `push` (`--force-with-lease` pinned to the remote value for `proofshift/*` branches only, a plain push for any other branch), and `rebase` with `rebase --abort` on a conflict.

**The Triage model provider** (`createAnthropicTriageProvider` in `src/triage.ts`): Omega's `AnthropicMessagesProvider` with `claude-haiku-5-5`, using `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`; `ANTHROPIC_BASE_URL` is optional). With `--triage model` and no key, the crew stops with an error (`NO_MODEL_KEY_ERROR` in `src/crew-wiring.ts`); it never falls back silently. Tirion's own model is chosen by `--build-provider-profile` and `--build-base-model` in `src/tirion.ts`.

**The report's Discord webhook** (`postToDiscord` in `src/report.ts`). Only when you pass `--discord-webhook-env NAME`. The URL is read from that environment variable, must start with `https://`, and is never written into an error message. The post is the headline and the "Needs you" list, cut at 1900 characters. A failed post is a printed warning, not a failed report.

## Budget mechanics

`Budget` in `src/budget.ts`, built by `createCrewDeps` in `src/crew-wiring.ts`.

- **The ceiling** is `budget_usd` from the config. Spent money is what an earlier process already spent, plus Triage, plus Tirion (`spentUsd`). `exhausted()` is true once it reaches the ceiling.
- **Triage spend** is metered by Omega: the Triage provider is wrapped by `createSpendBudgetedModelProvider` over a `createSpendBudgetLedger`, whose ceiling is the budget minus the spend restored from the ledger. Going over throws `OmegaSpendBudgetExceededError`; Triage then logs a `budget` event, stops, and the rest stay `QUEUED`. `claude-haiku-5-5` is not in Omega's price table, so `DEFAULT_PRICE_TABLE` carries an entry assumed at 1 USD per million input tokens and 5 USD per million output tokens. Rule-based Triage uses a free provider and is recorded as $0 and 0 tokens (`triageDetail` in `src/crew.ts`).
- **Tirion cost** is read from each result file (`usage.session.estimated_usd_micros`, in `src/tirion.ts`) and written into the `tirion` ledger event as `usdMicros=<n>`. `CrewLedger` hands every event to `Budget.observe`. A run with no result file is written as `usdMicros=unknown` and charged as $0.25 (`UNKNOWN_RUN_MICROS`), a conservative estimate. A run that never started costs 0.
- **Restart.** `restoredMicros` sums the `tirion` and `triage` events of the day's ledger (`runs/<local date>/ledger.jsonl`), so a restart in the same night keeps its budget. `countUnknownRuns` restores the count of estimated runs.
- **Stop conditions** (`stopReason` in `src/crew.ts`): the signal, an infrastructure failure, the `--hours` deadline, `--max-issues`, and the budget. At the ceiling the crew logs `budget_exhausted` (with a note when estimates are included) and starts no new issue. The issue in flight finishes.

## The report pipeline

`npm run report` (`scripts/report.ts`, `reportCommand` in `src/report.ts`).

- **Inputs.** (1) The ledger of the report's date. (2) Every day's ledger under `runs/`, to know when each record was queued. (3) The checkpoints of the keys that appear in that day's ledger. (4) The targets from the config, for links and base branches. (5) Live facts: for each merged issue, SonarQube's status, resolution and close date; each project's analyses and gate history; the base branch gate now (`collectSonarFacts` in `src/report-sonar.ts`); and the merge commit and changed-file count of each merged PR from `gh` (`getMergedPrFacts`).
- **As of the day.** The refused, still-open and resolved-upstream numbers describe the backlog at the end of the report's date (`src/report-as-of.ts`), so the report says the same on a later day. SonarCloud keeps one analysis per day once a day has passed, so facts read later can be "unknown" (see Limits in the README).
- **The six sections** (`buildDocument` in `src/report-document.ts`): "Needs you", "What shipped", "Before → after", "What broke, and what we did about it", "What we refused to touch" and "Receipt". The headline above them comes from the same document. A red base branch gate is put first under "Needs you" (`redBaseGates` in `src/report-document.ts`; `src/report-gate.ts` works out when it went red).
- **One document, two files.** `renderMarkdown` (`src/report-markdown.ts`) and `renderHtml` (`src/report-html.ts`) draw the same `ReportDocument`, so they say the same thing. They are written to `runs/<date>/morning-report.md` and `.html`.
- **Unknown, never a guess.** A read that fails leaves the fact unset, prints a warning and the report says "unknown" (`UNKNOWN` in `src/report-types.ts`).
