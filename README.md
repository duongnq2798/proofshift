# ProofShift

## What it is

ProofShift is a crew of Omega (`@future-agi/omega-core`) agents that works through a repository's real SonarQube backlog overnight. Every code change is made by Tirion (`tirion --prompt`), and nothing is merged until both the SonarQube pull-request quality gate and the repository's own behavior checks (`verify_cpu`) pass.

## The problem

Teams do not let an AI refactor their code overnight. Three fears are fair:

- **It changes behavior.** A "clean" fix can break what the code did. ProofShift merges only after the repo's own checks pass on the change, and a check whose baseline already fails (`no-regression`) must not get worse.
- **It duplicates work.** Several agents or retries fix the same thing twice. ProofShift keeps one live record per Sonar issue, one worktree and one branch per record, and rebases on the current `main` before it merges.
- **It cannot say what it refused.** ProofShift refuses by policy and writes every refusal, with its reason, into a Morning Report. The report also lists what went wrong.

## How it works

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

**Scout** (`src/scout.ts`) reads the open issues of the target's SonarQube project (`/api/issues/search`), keeps those that match `issue_filter`, and writes one `QUEUED` record per issue. The record key is `sha1(sonarIssueKey:filePath:baseBlobSha)` (first characters). A file in `refuse_paths` is refused here. Before each scan Scout waits until SonarQube has analysed the current tip of the base branch, so it never reads a stale analysis.

**Triage** (`src/triage.ts`) is an Omega app made with `createOmega` and `agent`. The `triage` agent must call `omega_handoff` once, to `fixer`, `needs_human` or `skip`. The three targets are agents on Omega's free `echo` model. The handoff to `needs_human` has a `handoffPolicies` entry with `requireApproval: true`. Nobody approves overnight, so that handoff stays blocked and the issue ends as refused. The model is `claude-haiku-5-5` (`--triage model`). `--triage rules` swaps only the model for a deterministic provider (`src/triage-rules.ts`); the agents, the handoffs and the approval policy are the same.

**Planner** (`src/planner.ts`) orders the issues Triage sent to the fixer: `priority_rules` first, then the fewest `verify_cpu` items touched, then MAJOR before CRITICAL, then by file, so neighbours in one file run one after another. The crew runs one issue at a time.

**The per-issue workflow** (`src/workflow.ts`) is an Omega workflow made with `defineWorkflow`, `toolStep` and `outputStep`, run by `AgentWorkflowRunner` on an `OmegaRuntime` with a `ToolRegistry`. It has six steps, `prepare → fix → verify → pr → gate → merge`. No step calls a model. Each step is a tool that is safe to run twice, because it looks at the issue record and at reality (git, GitHub, SonarQube) before it acts. The runner writes an Omega checkpoint after every step.

- **prepare** fetches the base branch, checks that the Sonar issue is still open and builds a git worktree from the current tip. Optional `setup` commands run once in the fresh worktree.
- **fix** runs Tirion:

  ```text
  tirion --prompt "Do the task given on stdin." --cd <worktree> --session-id ps-<key> --resume-existing \
    --build-provider-profile anthropic --build-base-model claude-sonnet-5-5 \
    --format result-json --result-file <file> --prompt-permission-mode fail-on-ask \
    --timeout 900 --max-model-requests 40
  ```

  The task text goes on stdin. `--session-id ps-<key>` plus `--resume-existing` means we choose the session id and write it to the checkpoint before the call, so after a crash the same command re-enters the same Tirion session. `--result-file` gives us the cost (`estimated_usd_micros`) and Tirion's summary; if Tirion leaves no file, the cost is recorded as unknown, not zero. `--prompt-permission-mode fail-on-ask` means Tirion can never wait for a human: a command that would need approval fails. `--timeout` and `--max-model-requests` cap one run. Tirion runs under Omega's `SubagentSupervisor` with `createShellSubagentProfile`, `FileSubagentSessionStore` and `LocalSandbox`, and the crew calls `sweepStaleSessions` on start. Tirion gets only the allowed environment variables (`TIRION_BUILD_*`, `TIRION_VORTEX_*`, `HOME`, `PATH`, `TIRION_HOME`).
- **verify** is the behavior gate. It runs the `verify_cpu` items the diff touches, plus the items that belong to no package (lint, typecheck, `make` targets). Mode `pass` needs a pass. Mode `no-regression` runs the command on the base commit once, saves the set of defects, and fails the head only if it adds a defect. A run that crashed because of the environment (missing module, command not found, timeout) is `broken`, never a regression. The diff must also stay inside the allowed scope (`assertDiffScope`).
- **pr** pushes the branch `proofshift/<key>` and opens a PR with `gh`.
- **gate** polls SonarQube for the PR analysis of that exact head commit and reads `/api/qualitygates/project_status?pullRequest=`. If the gate fails, the failure goes back to Tirion as feedback (or, if `main` moved, the branch is rebased first and no Tirion round is spent).
- **merge** re-checks that the issue is still open and that the branch was verified on the current `main` (it rebases and verifies again if not), then runs `gh pr merge --squash --match-head-commit <verified head>`.

**Two gates, because they answer different questions.** The SonarQube PR gate says the new code is cleaner: no new bug, smell or vulnerability. It says nothing about behavior. `verify_cpu` says the behavior did not change: the repo's lint, typecheck and tests, and for Timber a silhouette gate on two monuments. Neither alone is enough. On Timber, PR #4 passed `verify_cpu` and still failed the Sonar gate once. For a check that already fails on the base (`chua-mot-cot` has 8 defects), `no-regression` still blocks a change that adds one.

**Budget** (`src/budget.ts`) uses Omega's `createSpendBudgetLedger` and `createSpendBudgetedModelProvider` to meter Triage. Tirion's cost is added from each result file. An unknown cost is charged as 0.25 USD per run. The crew stops at the deadline, at the budget ceiling or when the backlog is empty. SIGINT or SIGTERM stops new work and lets the issue in flight finish.

## What it refuses, and why

Refusal reasons are written to the ledger and listed in the Morning Report under "What we refused to touch".

| Rule | When | Real example (from `runs/2026-12-20/morning-report.md`) |
| --- | --- | --- |
| `refuse_paths` | The file matches a glob in the target's config. Scout refuses it before any model runs. | `S6505` in `.github/workflows/ci.yml` (Timber): "the file matches refuse_paths in the config" |
| `needs_human`, next to a refused path | The file sits in the directory a `refuse_paths` entry names. | `S2871` in `model-builder/src/hypergraph.ts` (Timber): "needs a human: rules: next to a refused path" |
| `needs_human`, security | `typescript:S4036` (PATH) outside `test/` and `scripts/`, or a VULNERABILITY above MAJOR. | `S4036` in `src/verify.ts` (our own repo): "needs a human: rules: S4036 (PATH) outside test/ and scripts/". `S5443` in `scripts/build-og-card.mjs` (Timber): "CRITICAL vulnerability needs a human" |
| Retries exhausted | `max_retries_per_issue` Tirion rounds failed the behavior gate or the Sonar gate. | Three `S2871` issues in Timber's `source-scraper/src/report.ts` ended `retries exhausted`. The refusal was wrong; see "What went wrong" below. |
| Superseded | The file changed after the issue was queued, so Scout queued a newer record for the same Sonar issue. The older record is retired, its PR is closed with a comment, and its branch is kept. | `S8786` in `src/tirion.ts`: PRs #11, #13 and #14 closed as superseded. |
| Resolved upstream | SonarQube no longer lists the issue, so there is nothing to fix. | `S2310` in `src/git.ts`: PR #17 closed, "resolved upstream: no longer open in SonarQube". |

The auth, crypto, CI and deployment rules in `src/triage-rules.ts` also send an issue to `needs_human`. Each issue gets one final outcome in the report, however many records it had: fixed, refused, still open or resolved upstream.

## Crash safety

The crew can be killed at any moment and must neither repeat work nor lose it.

- **Idempotency key.** `sha1(sonarIssueKey:filePath:baseBlobSha)`. The same change on the same code always has the same key. One live record per Sonar issue is enforced on top of it (`assertOneLivePerIssue`).
- **Deterministic names.** Branch `proofshift/<key>`, Tirion session `ps-<key>`, worktree `<worktreeRoot>/<key>`.
- **Commit trailers.** Every fix commit carries `ProofShift-Key` and `ProofShift-Attempt` trailers. After a crash, a commit with the trailer proves Tirion already finished, so it is not run again.
- **Checkpoints.** One atomic JSON record per issue in `.proofshift/checkpoints/<key>.json` (git-ignored) holds the state, the attempt and the session id. The Omega workflow checkpoint is next to it (`<key>.omega.json`). The ledger `runs/<date>/ledger.jsonl` is append-only.
- **State machine.** `QUEUED → WORKTREE_READY → TIRION_RUNNING → LOCAL_VERIFIED → PR_OPEN → SONAR_PENDING → GATE_PASSED → MERGED`, with `REFUSED` reachable from every state. The only way out of `REFUSED` is the operator command `requeue`.
- **Reconcile** (`src/reconcile.ts`) runs at every start. It compares each saved record with git, GitHub and SonarQube and never mutates the record. It decides:

| Saved state | What reconcile finds | Decision |
| --- | --- | --- |
| `QUEUED` | nothing started | `start` |
| `WORKTREE_READY` | worktree missing, or HEAD is not the base | `recreateWorktree`, else `start` |
| `TIRION_RUNNING` | a commit with the trailer exists | `skipToVerify` (Tirion not rerun) |
| `TIRION_RUNNING` | no trailer commit | `resumeTirion` in the same session (dirty or clean worktree) |
| `LOCAL_VERIFIED` | a PR for the branch exists / only the remote branch / neither | `adoptPr` / `openPr` |
| `LOCAL_VERIFY_FAILED`, `GATE_FAILED` | failed earlier | `retryOrRefuse` |
| `PR_OPEN`, `SONAR_PENDING` | PR open / merged / closed by someone | `pollGate` / `markMerged` / `refuse` |
| `GATE_PASSED` | the Sonar gate belongs to the PR head | `merge`, else `pollGate` |
| `MERGED`, `REFUSED` | PR really merged | `skip` |

**The pull-the-plug test.** `npm run plug-test` starts the crew, kills the process group with SIGKILL when an issue enters a chosen state (`--at TIRION_RUNNING|LOCAL_VERIFIED|PR_OPEN|SONAR_PENDING`, or a random state from `--seed`), restarts it and checks four things: no duplicate work, resumed and not restarted, ledger intact, every issue finished. It writes a Markdown report. Two kinds of record exist: fixture mode and real.

**Fixture mode.** The three records in [`docs/evidence/`](docs/evidence/) all say PASS:

- [`plug-test-fixture-2026-12-19.md`](docs/evidence/plug-test-fixture-2026-12-19.md)
- [`plug-test-fixture-2026-12-19-161606.md`](docs/evidence/plug-test-fixture-2026-12-19-161606.md)
- [`plug-test-fixture-2026-12-19-161836.md`](docs/evidence/plug-test-fixture-2026-12-19-161836.md)

They use a throwaway git repo, a fake SonarQube, a fake GitHub and a fake Tirion script. They test the crash and resume logic, not the integrations. They are kept in `docs/evidence/` and not in `runs/`, which holds only real runs.

**Real plug-test.** On 2026-12-20 we ran the plug-test three times against the Timber target with the real SonarQube Cloud, GitHub and Tirion (`--target timber --max-issues 2 --triage rules --hours 1`). Each run killed the crew's process group with SIGKILL in a different state and restarted it 1–2 s later:

| Run | Killed at | Reconcile decision for the issue in flight | PR merged | Verdict |
| --- | --- | --- | --- | --- |
| [`plug-test-163642.md`](runs/2026-12-20/plug-test-163642.md) | `TIRION_RUNNING` | `resumeTirion: no trailer commit, clean worktree` | #10 | **FAIL** on "No duplicate work"; the other three checks PASS |
| [`plug-test-164540.md`](runs/2026-12-20/plug-test-164540.md) | `SONAR_PENDING` | `pollGate: PR #11 still open` | #11 | **FAIL** on "No duplicate work"; the other three checks PASS |
| [`plug-test-165620.md`](runs/2026-12-20/plug-test-165620.md) | `LOCAL_VERIFIED` | `openPr: no remote branch and no PR` | #13 | **PASS** on all four checks |

**Why the first two say FAIL.** The verdict was wrong, not the crew. GitHub's squash-merge commit on `main` copies the `ProofShift-Key` trailer, and the verdict counted it as a second attempt for the same key (fixed in [P12i](prompts/P12i-plug-verdict-squash.md), `63eb2dd`). After that fix, the verdict still counted the same squash commit twice, once from the rebased branch's history (fixed in [P12j](prompts/P12j-plug-verdict-dedupe.md), `b0dea95`). In both runs the behavior was right: one branch and one PR per key, and no repeated Tirion call. The third run, after both fixes, passes. Its "Issues finished" line reads "3 of 2" because the plug-test's own shutdown killed the restarted crew's next issue (`b38cc46019`) during `setup`, and it was counted as a refusal (fixed in [P12k](prompts/P12k-setup-signal.md), `16fcf7e`).

These are three kill-and-resume records for three states. What is still untested for real is in Limits.

## Real results

### 2026-12-20

Reports: [`morning-report.md`](runs/2026-12-20/morning-report.md), [`morning-report.html`](runs/2026-12-20/morning-report.html). Ledger: [`ledger.jsonl`](runs/2026-12-20/ledger.jsonl) (1681 lines). Two targets that day: our own repo (project A) and the Timber target (project B).

Headline, copied from the report:

> **13 crew runs, 1h33m of work · 25 PRs merged · 22 Sonar issues closed · 1 merge did not close its issue · 2 redundant merges · 17 refused · 39 still open · 1 resolved upstream · 3 crashes at 16:37, 16:47 and 16:58, resumed cleanly · $2.29 + unknown**

This is the headline as the report reads now, after P12n, P12p and P12q. The version generated on 2026-12-20 (commit `3ee7d09`) read "23 Sonar issues fixed (25 PRs merged, 2 of them duplicate no-ops) · 17 refused · 39 still open · 1 resolved upstream", with the rest the same. The very first version said "19 Sonar issues fixed (21 PRs merged, 2 of them duplicate no-ops)", and the first version of this README copied it. The operator later checked every merged record against SonarQube, and those counts were wrong (see the corrected counts below).

The 13 runs: runs 1–7 are the crew runs on both targets. Runs 8–13 are the three real plug-tests. Runs 8, 10 and 12 were killed on purpose with SIGKILL (the "3 crashes"), and runs 9, 11 and 13 are the restarts. Run 13 ended with a signal from the plug-test's own shutdown. Runs 1 and 2 were stopped by hand with SIGINT because of P12a and P12b. The 1h33m is the sum of the runs. The first event to the last event spans 5h41m, and the time down after the three crashes adds up to 13 s. Triage was rule-based (81 calls), so it cost $0. The report counts 45 Tirion runs. Tirion cost $2.29 for the runs whose cost we know, plus 4 runs whose cost is unknown (before the P12a fix).

The refused, still-open and resolved-upstream numbers describe the backlog at the end of the report's day. Before P12p and P12q they were read from the current checkpoint store, so generating the report again on a later day gave other numbers (20 refused, 33 still open).

#### Project A: `duongnq2798/proofshift` (our own repo)

SonarQube Cloud project `duongnq2798_proofshift`, automatic analysis, the default quality gate (never changed). The first analysis (2026-12-19) found 12 open issues and gate `NONE`, because there was no new-code baseline yet. After the day (analysis of commit `a3b88b5`) the quality gate is **OK**. One issue is left open on purpose: `typescript:S4036` (PATH) in `src/verify.ts`, refused as `needs_human`.

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| bugs | 5 | 0 | -5 |
| code smells | 6 | 0 | -6 |
| vulnerabilities | 1 | 1 | 0 |
| reliability rating | D | A | better |
| security rating | B | B | unchanged |
| cognitive complexity | 878 | 1039 | +161 |
| quality gate | NONE | OK | |

The crew merged PRs #1–#10, #12, #15 and #16 (13 PRs). #4 (+2 −2) and #9 (+7 −1) were **redundant**: #3 and #8 had already closed the same Sonar issues (in the analyses at 04:45:50Z and 04:58:18Z), but neither PR has an empty diff. So **11 Sonar issues were closed**. It closed #11, #13, #14 and #17 with a comment (superseded or stale base) and kept their branches. 0 PRs were open at the end. Cognitive complexity went up. Some of it comes from the Sonar fixes themselves (the per-PR change in the report goes up to +5). The P12a–P12c fix commits also landed on `main` the same day, and `ncloc` grew from 10334 to 12554.

**2026-12-21.** The quality gate on `main` went **ERROR** after the push of P13d: the analysis of `a2b580a` (`new_reliability_rating` 4) found one new bug, `typescript:S2871` (`.sort()` without a compare function) at `src/report.ts:87`, in `readAllLedgers`. That line was last changed by the P12q fix commit `ec64bcf`. Our own fix commits (P12a–P12q) are built by Tirion and pushed to `main` directly, without a crew PR and its Sonar PR gate, so only the main-branch gate caught it. Run 4 fixed it: PR #18 passed both gates and the crew merged it, and the analysis of `4a3936e` has gate **OK** again. In total the crew has merged 14 PRs on this repo (#1–#10, #12, #15, #16, #18) and closed 12 Sonar issues. Cognitive complexity went up from 1039 to 1354, mostly from the P12d–P12q code.

Check it: [SonarQube project](https://sonarcloud.io/project/overview?id=duongnq2798_proofshift), [gate API](https://sonarcloud.io/api/qualitygates/project_status?projectKey=duongnq2798_proofshift), [GitHub PRs](https://github.com/duongnq2798/proofshift/pulls?q=is%3Apr).

#### Project B: `duongnq2798/timber-nightshift-target` (the Timber target)

SonarQube Cloud project `duongnq2798_timber-nightshift-target`, automatic analysis, default gate. Four short runs (`--max-issues 3` each) merged PRs #2–#9. The three real plug-tests (above) merged PRs #10–#13, all `typescript:S8786`. On 2026-12-20 that is 12 PRs, #2–#13: 5 × `typescript:S2871` (an explicit compare function on a `.sort()` of strings) and 7 × `typescript:S8786` (regexes rewritten without super-linear backtracking). PR #5 (+1 −1) changed the regex in `src/lib/facts.ts:13`, but SonarQube kept that issue open; PR #17 on 2026-12-21 closed it (`closeDate` 2026-12-20T22:52:31Z, the analysis of `b28d7433`). So the 2026-12-20 report says "25 PRs merged · 22 Sonar issues closed · 1 merge did not close its issue · 2 redundant merges". Before P12n it said "23 Sonar issues fixed". With the 2026-12-21 run, the crew has merged 16 PRs on Timber (#2–#17) and **closed 15 Sonar issues**. PR #1 on that repo is a manual spike from 2026-12-19, not the crew's.

The operator checked every merged record against SonarQube: all 29 merged records' Sonar issues are now `CLOSED/FIXED`.

| Measure | Before (first analysis) | After (analysis of `b28d743`, after #17) |
| --- | --- | --- |
| Open issues | 69 | 52 |
| Bugs | 13 | 6 |
| Code smells | 39 | 29 |
| Cognitive complexity | 6365 | 6407 |
| Reliability | D | D |
| Gate | OK | OK |

This table is the analysis of `b28d743`, after #17. It replaces the earlier `08393a4` table. Reliability is D before and D after; other bugs remain. Cognitive complexity went up a little: the explicit comparators, the digit-grouping loop and the hand-written parser in #17 add branches. We say so rather than hide it. One more caveat on these numbers:

- The Morning Report counts `67c304cffc` (`S2871`, `source-scraper/src/report.ts:117`) as refused, because it was generated before P12g. SonarQube later showed no `S2871` left in that file: PR #9 had already fixed it.

Operator review of the regex PRs: each keeps the same results. For #5 the captures differ only by whitespace that `parseFacts` trims (checked on all 57 real fact lines). For the later ones the operator compared old and new behavior: #10 (`slugify`) on 1.5 million random inputs, 0 differences; #11 and #12 on 400,000 random inputs each, 0 differences; #13 trims the capture on the next line, the same as #7.

Independent fresh-clone checks of the Timber target passed every `verify_cpu` command at `7ed6dc8` (after the first Timber run) and again at `08393a4` (after 8 merged PRs), with the same numbers both times: root lint, typecheck and tests; model-builder 73 tests, orchestrator 595, source-scraper 32, texture-pipeline 124; the `chua-mot-cot` silhouette gate at its baseline of 8 defects (no regression) and `khue-van-cac` with 0 defects. A third check, on a fresh clone of `b28d743` (after #17), gave the same results.

Check it: [SonarQube project](https://sonarcloud.io/project/overview?id=duongnq2798_timber-nightshift-target), [GitHub PRs](https://github.com/duongnq2798/timber-nightshift-target/pulls?q=is%3Apr).

#### What went wrong

The first real day found seven pipeline bugs and one config bug, the real plug-tests found four more (P12h–P12k), the 2026-12-21 run found four more (P12l–P12o), regenerating the 2026-12-20 report on a later day found two more (P12p, P12q), and the long run of 2026-12-21 found two more (P12t, P12u), and its Morning Report found a third (P12v). Each has a task prompt in [`prompts/`](prompts/) and a fix commit in `git log`. We list them because a night run you cannot trust is not worth running.

| Prompt | What went wrong | Fix commit |
| --- | --- | --- |
| [P12a](prompts/P12a-first-real-run-fixes.md) | Tirion does not create the folder of `--result-file`, so no result was read and the cost showed as $0. Tirion also exited 1 because its sandbox cannot run our git tests, and a correct one-line diff was thrown away. | `c7e8a62` |
| [P12b](prompts/P12b-supersede.md) | One Sonar issue was live under two keys, because the key includes the file's blob and the file had changed. PR #4 came after #3 had closed the same Sonar issue, PR #9 after #8, and #11, #13 and #14 were opened from stale bases. | `57b4b39` |
| [P12c](prompts/P12c-honest-report.md) | The report counted keys, not issues, showed an unknown cost as $0 and showed a fake token count for rule-based Triage. Scout also read a stale analysis, queued an issue that was already fixed and ran Tirion on it ($0.05). | `4d7c910` |
| [P12d](prompts/P12d-fresh-base.md) | On Timber, a worktree was built from the scan-time base. PR #4 failed the Sonar gate once (`new_reliability_rating`) and cost one extra Tirion round. | `a548bfe` |
| [P12e](prompts/P12e-report-duration.md) | The headline showed the first-to-last span as if it were working time. | `af3e305` |
| [P12f](prompts/P12f-baseline-env.md) | A `no-regression` baseline that crashed on a missing dependency (`ERR_MODULE_NOT_FOUND`) was compared as if it were real (2 defects against a healthy 8). Three correct fixes in `source-scraper/src/report.ts` were refused. After the fix they were requeued with `crew requeue`: two merged (#8, #9) and the third was already fixed by #9. | `d39a697` |
| [P12g](prompts/P12g-no-change-resolved.md) | A run with no change on an issue that another PR had just fixed was counted as a refusal. Tirion was right to change nothing. | `c3fa659` |
| config | The verify command `npm test -- --workspace <pkg>` crashes on the target's Vitest 5, so every Timber issue would have been refused. A dry run showed it before the real run. Fixed in `proofshift.yml` by Claude Code. | `c69de9c` (`config(timber): …`) |
| [P12h](prompts/P12h-plug-test-triage.md) | The plug-test could not pass `--triage` (or `--hours`) to the crew, so a real plug-test could not run rule-based. | `0d4d9a3` |
| [P12i](prompts/P12i-plug-verdict-squash.md) | The plug-test verdict counted GitHub's squash-merge commit on `main` (it copies the `ProofShift-Key` trailer) as a second attempt, and said FAIL on "No duplicate work" for a correct run. | `63eb2dd` |
| [P12j](prompts/P12j-plug-verdict-dedupe.md) | The verdict still counted the same squash commit twice, once from the rebased branch's history. Another false FAIL. | `b0dea95` |
| [P12k](prompts/P12k-setup-signal.md) | A `setup` command killed by the plug-test's own shutdown signal was counted as a refusal (`b38cc46019`, `QUEUED → REFUSED`), though the same command succeeds when run again. | `16fcf7e` |
| [P12l](prompts/P12l-preflight-retriage.md) | Run 1 on 2026-12-21 started from a shell without `~/.local/bin` on `PATH` (operator error). `tirion` was not found, so `b38cc46019` and `079306f9a3` were refused after "attempts" that never started, and the budget charged $0.25 for each of the 4 attempts ($1.00 for runs that never started). Now a preflight stops the crew before it touches anything. A Tirion that never started is not an attempt. `crew requeue … --retriage` lets Triage decide again. | `d123c09` |
| [P12m](prompts/P12m-triage-at-start.md) | At start-up the crew scouted but did not triage, so newly queued and retriaged issues waited behind older decisions for 30 minutes, or for the whole of a short run. | `3086750` |
| [P12n](prompts/P12n-report-scope-and-closer.md) | The daily report listed earlier days' merges and called the wrong PR a "duplicate no-op". Now each merge is classified by the Sonar analysis that closed its issue. | `1442597` |
| [P12o](prompts/P12o-report-other-days.md) | "Merged on earlier days" also counted later days. | `e50bbe5` |
| [P12p](prompts/P12p-report-backlog-as-of-day.md) | The refused, still-open and resolved-upstream numbers were read from the current checkpoint store, so they changed when the report was generated again on a later day (20 refused, 33 still open). Now they describe the backlog at the end of the report's day. | `007c28e` |
| [P12q](prompts/P12q-report-created-at.md) | P12p dated a record by its first transition instead of its `queued` ledger event, which dropped records queued on 2026-12-20 that first moved on 2026-12-21. Now the day-20 backlog numbers (17, 39, 1) are the same as in the version generated on 2026-12-20. | `ec64bcf` |
| [P12t](prompts/P12t-sandbox-roots-and-transient-errors.md) | P12r moved Express worktrees outside the sandbox root (`worktree_dir`). Every Express Tirion run was refused before it started and charged $0.25 of phantom budget, until the budget stopped the night. Now each target's sandbox covers its worktrees, a run that never started costs $0 and is not an attempt, the ledger says why a Tirion run failed, and network errors are retried. | this commit (`fix(tirion): sandbox covers worktree_dir; …`) |
| [P12u](prompts/P12u-happy-eyeballs-timeout.md) | Frequent `fetch failed` during the long run (`retrying SonarQube request … after: fetch failed`, some records out of retries). The cause was Node's 250 ms happy-eyeballs attempt timeout on this network path (`ETIMEDOUT` after about 1 s), hidden behind `fetch failed`. Fixed by a 2 s attempt timeout (`PROOFSHIFT_CONNECT_ATTEMPT_MS` overrides it), and retry and failure lines now carry `error.cause`. Measured: 2/14 failures before, 0/20 after. | this commit (`fix(net): 2s happy-eyeballs attempt timeout; …`) |
| [P12v](prompts/P12v-report-wait-union-and-base-gate.md) | The 2026-12-21 Morning Report showed "-26% working, 126% waiting", because Sonar wait was summed over PRs that waited at the same time, and it did not show that Express's base branch gate had turned red. The gate went red on new-code duplication: SonarCloud skips duplication conditions under 20 new lines, so every PR gate passed while `main` crossed 20 lines. Now the wait is the wall-clock union, with the sum shown beside it; the report shows each target's base branch gate before and after and flags a red one under Needs you. | this commit (`fix(report): wall-clock Sonar wait; base branch quality gate before/after and in Needs you`) |

Runs 1 and 2 on our own repo were stopped by hand because of P12a and P12b. The operator notes in the report say so.

**Triage mode.** All the runs on 2026-12-20 used `--triage rules`, because no `ANTHROPIC_API_KEY` was set. The Omega Triage agent, its handoffs and the `needs_human` approval policy ran, but a deterministic rule provider made the choices, not a model. The report shows "81 calls, rule-based, $0, no model tokens". Model triage (`claude-haiku-5-5`) has now run on 2026-12-21: 9 decisions, $0.04 across both targets (run 3 on Timber made 7 of them for $0.03; run 4 on our own repo made 2; see below). That is two short runs, not a measure of model triage quality.

### 2026-12-21: first model-triage run

Report: [`morning-report.md`](runs/2026-12-21/morning-report.md). Ledger: [`ledger.jsonl`](runs/2026-12-21/ledger.jsonl). Targets: Timber (runs 1–3) and our own repo (run 4). Headline, as regenerated:

> **4 crew runs, 21m00s of work · 5 PRs merged · 5 Sonar issues closed · 19 refused · 35 still open · no crashes · $0.34 + unknown**

The report's receipt shows Triage `model`: 9 Omega triage calls, $0.04, 26,211 tokens; 9 Tirion runs. The ledger has 420 lines. When SonarQube or GitHub cannot be reached while the report is built, a merge's result says `unknown` and a warning is printed; the report does not guess. This happened twice on 2026-12-21 on a network error, and generating the report again fixed it.

- **Run 1 (05:23).** Started from a shell without `~/.local/bin` on `PATH` (operator error). `tirion` was not found, so `b38cc46019` and `079306f9a3` were refused after "attempts" that never started, and the budget charged $0.25 for each of the 4 attempts. An operator note in the ledger says so. This led to P12l.
- **Run 2 (05:31).** The P12l preflight was checked live first. With `tirion` not on `PATH`, the crew printed `preflight: tirion not runnable`, exited 1, and no checkpoint changed. The two keys were then requeued with `--retriage`. Run 2 merged #14 and #15, which had older `fixer` decisions, but Triage was never asked about the requeued keys. This led to P12m.
- **Run 3 (05:42), after P12m: the first real model-triage run** (`--triage model`, `claude-haiku-5-5`).
  - 7 decisions: 6 `fixer`, 1 `needs_human`. The Omega spend ledger metered $0.03 and 20,564 tokens for the 7 calls.
  - The `needs_human` was `S4036` in `orchestrator/src/executors.ts:459`. The model's reason: the bare `make` lookup depends on `PATH`, and fixing it means choosing an absolute path or a trusted-`PATH` policy, which is a security and deployment decision. Rule-based triage had also sent the earlier `S4036` record there.
  - 5 of the 7 issues had been queued on earlier runs and never triaged, because of the P12m bug.
  - Run 3 merged #16 (`S2871`, `orchestrator/src/vlm-views.ts`) and #17 (`S8786`, `src/lib/facts.ts`). The other 4 `fixer` issues are still queued.
  - Before run 3, Scout retired the two requeued keys as superseded, because #14 and #15 had changed the file. The same Sonar issues were queued under new keys and triaged by the model.
- **Run 4 (06:31), on our own repo** (`--target proofshift --triage model --max-issues 1`).
  - Scout queued 2 issues and model triage made 2 decisions: `fixer` for `typescript:S2871` and `needs_human` for `S4036` at `src/verify.ts:120`. The model's reason for the `S4036`: the bare `bash` lookup through `PATH` in a login shell; fixing it means an absolute shell path or a `PATH`-hardening policy, a portability and security decision. Rule-based triage gave the same outcome on 2026-12-20.
  - Tirion's fix cost $0.05. PR #18 passed the Sonar PR gate and the behavior gate (3/3 commands), and the crew merged it.
  - The change sorts ledger folder names that match `YYYY-MM-DD` with `localeCompare`. For such names the order is the same as before.
  - The analysis of `4a3936e` (after #18): gate **OK**, bugs 0, reliability A, security B, 1 open issue (the `S4036`), cognitive complexity 1354, `ncloc` 15993.

**Gates for #14–#17.** All 4 passed the Sonar PR gate, and the behavior gate passed in no-regression mode (9 → 9 defects). #17 took the cognitive complexity of `src/lib/facts.ts` from 6 to 12, because it replaced a regex with a hand-written parser.

**Independent check of `b28d743`.** On a fresh clone: root lint, typecheck and tests pass; package tests pass (model-builder 73, orchestrator 595, source-scraper 32, texture-pipeline 124); the `chua-mot-cot` silhouette gate has 8 defects, the same as the baseline; `khue-van-cac` has 0 defects.

**Operator behavior review of #14–#17.**

- **#14:** same language. The rewrite only moves the optional `[]` group, and its capture was unused.
- **#15** (`^\s+` → `^[ \t]+`, with the `m` flag): identical on all 7 real blocks of `source-scraper/SOURCES/khue-van-cac/sources.yaml`, and identical on 300,000 random blocks indented with spaces and tabs. It differs only when indentation uses other whitespace (` `, `\v`, `\f`), which YAML does not allow for indentation. So the model's triage reason ("without changing what matches") holds for valid YAML only.
- **#16:** `localeCompare` versus the default sort on 200,000 random sets of paths shaped like Timber's run directories (`runs/<slug>/<runId>/…/photos`), with 0 order differences. No real `orchestrator/runs` directory exists to test, because it is git-ignored.
- **#17:** the new parser matches the old regex on all 754 lines of the three real fact files, and on 3,000,000 structured random lines (2,249,914 of which the old regex accepts), with 0 differences.

## Run it yourself

**You need:** Node >= 22.18, `git`, the [GitHub CLI](https://cli.github.com/) (`gh`) logged in, and `tirion` on your `PATH`. Use a GitHub token that can push branches and merge PRs on **your own fork** of the target, never on a repo you do not own. A public SonarQube Cloud project is readable without a token; set `SONAR_TOKEN` for a private one. The target needs automatic analysis (or CI analysis) so that SonarQube analyses PRs.

```sh
npm install
cp .env.example .env     # then fill in the values; .env is git-ignored
```

Names in `.env.example` (values stay in `.env`):

| Name | Use |
| --- | --- |
| `GITHUB_TOKEN` | GitHub access for `gh` |
| `SONAR_TOKEN` | optional; public SonarQube Cloud projects are readable without it |
| `TIRION_BUILD_PROVIDER_PROFILE`, `TIRION_BUILD_BASE_MODEL` | Tirion's model provider and model |
| `TIRION_VORTEX_TOKEN`, `TIRION_VORTEX_CLOUD`, `TIRION_VORTEX_ORGANIZATION`, `TIRION_VORTEX_PROJECT` | Vortex, if you connect it to Tirion |
| `ANTHROPIC_API_KEY` | the Triage model (`claude-haiku-5-5`) for `--triage model` |

A minimal `proofshift.yml` (see [`proofshift.example.yml`](proofshift.example.yml) for every key, and [`proofshift.yml`](proofshift.yml) for the real one):

```yaml
budget_usd: 6                 # whole-night ceiling
max_retries_per_issue: 2      # Tirion rounds per issue, then REFUSED
pacing: { sonar_poll_seconds: 20, sonar_timeout_minutes: 20 }
targets:
  - name: myrepo
    repo: OWNER/myrepo
    sonar_project: OWNER_myrepo
    base_branch: main
    setup: ["npm ci --ignore-scripts --no-audit --no-fund"]
    verify_cpu: ["npm run lint", "npm run typecheck", "npm test"]
    refuse_paths: [".github/workflows/**", "**/*.secret*", ".env*", "package-lock.json"]
    issue_filter:
      types: [CODE_SMELL, BUG, VULNERABILITY]
      max_severity: CRITICAL
      priority_rules: ["typescript:S2871"]
```

A `verify_cpu` item can also be `{ cmd: "...", mode: no-regression }` for a check whose baseline already fails.

Commands:

```sh
# plan only: no git, no Tirion
npm run crew -- --config proofshift.yml --target myrepo --dry-run

# a real run: 7 hours, at most 3 issues, rule-based Triage (no model key needed)
npm run crew -- --config proofshift.yml --hours 7 --target myrepo --max-issues 3 --triage rules

# pull-the-plug test (add --fixture for fakes instead of the real services)
npm run plug-test -- --config proofshift.yml --target myrepo --issues 3

# Morning Report -> runs/<date>/morning-report.md and .html
npm run report -- --date 2026-12-20

# the operator's way out of REFUSED: back to QUEUED, attempt reset to 0
npm run crew -- requeue <key> [<key>...] --reason "why" --retriage

# record why something happened, without rewriting the ledger
npm run crew -- note --about <ISO time> "why run 1 was stopped"
```

`--stay` keeps the crew on shift until `--hours` is up: when the backlog is empty it waits for the next scout (every 30 minutes) instead of ending the run, because merges and new commits can bring new issues overnight. The idle waits are logged (`idle`, `idle_end`), and the morning report separates them from work time (`shift 6h31m, of which 3h12m working (49%), 3h19m idle`). `--triage model` is the default and needs `ANTHROPIC_API_KEY`. `--hours` defaults to 7. `--retriage` on `requeue` lets Triage decide again. The crew checks that `tirion --version` runs before it starts. A target can set `fixer_test`, a plain command that replaces `npm --prefix <pkg> test` as the one check Tirion may run (for tests its sandbox cannot run). The behavior gate still runs everything. A target can set `worktree_dir` (relative to the project root, or absolute) to keep its worktrees at `<worktree_dir>/<key>` instead of `.proofshift/worktrees/<target>/<key>`, because some repos' tools behave differently under a dot-directory or under another project's ESLint config (Express's `sendFile` refuses dot segments, and its ESLint 8 finds our flat config). It must not be inside the target's own clone, and `requeue` reads `proofshift.yml` from the project root to find it.

Develop it with `npm test`, `npm run lint` and `npm run typecheck`.

## ProofShift and Vortex

Vortex fixes the issues that Tirion's own change creates, inside one run. ProofShift does what Vortex does not: it takes an existing backlog and runs for hours, isolates each issue in its own worktree, blocks merges on behavior, refuses by policy, survives crashes, tracks a budget and writes a report. The two can work together: the `TIRION_VORTEX_*` variables let Tirion use Vortex inside the fix step.

## Limits

- **Model triage has run on two short real runs (9 decisions), not a full night.** Its quality is not yet measured beyond the operator reading each decision.
- **ProofShift's own fix commits go to `main` without a PR gate.** One of them added a Sonar bug (`S2871` at `src/report.ts:87`), which the main-branch gate caught and the crew fixed in PR #18.
- **Real kill-and-resume is recorded for three states only.** `TIRION_RUNNING`, `SONAR_PENDING` and `LOCAL_VERIFIED` (see the real plug-test above). Not yet tested for real: a kill at `GATE_PASSED` or `PR_OPEN`, a kill during the merge itself, and a kill on a target other than Timber. The three fixture-mode records all kill at `TIRION_RUNNING` too, so those states rest on unit tests of reconcile only. The first two real records also carry a FAIL verdict from a verdict bug, so only the third is a clean PASS.
- **Tirion's sandbox cannot run tests that `git push` to a local bare repo** (`Invalid cross-device link`). That is why `fixer_test` exists. Our own config excludes two test files from the fixer's check; the behavior gate runs the full suite outside the sandbox.
- **The cost of 4 early Tirion runs is unknown.** They ran before the P12a fix, and no result file was read.
- **One issue at a time.** There is no parallelism, so a night is slow. On 2026-12-20, 40 Tirion runs and 25 merged PRs took 1h17m of crew time.
- **Short real runs.** The Timber runs used `--max-issues 3`. We have not run a full 7-hour night, and the longest single crew run was 29 minutes.
- **Only two kinds of mechanical fix were merged on Timber** (`S2871`, `S8786`), chosen by `priority_rules`. Most of Timber's backlog is untouched: 52 issues were open at the analysis of `b28d743`.
- **The behavior gate is only as strong as the repo's checks.** For the regex PRs we also read the diffs by hand, and for #10–#13 the operator compared old and new behavior on random inputs.
- **Triage by rules is crude.** It refuses by directory (everything next to a refused path), not by what the change would do.
- **A SonarQube lag can cost a round.** The Sonar analysis of a merge arrives after the merge, so the report's numbers can trail reality (see the Timber caveats above).
- Our own `proofshift.yml` refuses `.env*` and `package-lock.json`; a real team must pick its own `refuse_paths`.

## Tools used to build this

- **Tirion** is the main build tool. Every commit under `src/` and `test/` was written by Tirion from the task prompts in [`prompts/`](prompts/) (P01–P13). The `fix(typescript:…)` commits on `main` were made by ProofShift itself, through Tirion, and merged by the crew.
- **Claude Code** was a secondary tool. It wrote the spec ([`docs/SPEC.md`](docs/SPEC.md), in Vietnamese) and the task prompts, ran the spikes, operated the crew runs, checked Tirion's work independently (tests, lint, typecheck, secret scan), and made the `config(timber)` fix and the run-evidence commits. Commits made with Claude Code carry a `Co-Authored-By: Claude` trailer.
- **SonarQube Cloud**: the backlog, the PR quality gate and the measures.
- **Omega** (`@future-agi/omega-core`): the Triage agents, the per-issue workflow, the Tirion supervisor and the spend budget.
- **GitHub CLI** (`gh`): branches, PRs, closing and merging.

See also [`PRIOR-WORK.md`](PRIOR-WORK.md).

## License

MIT. See [`LICENSE`](LICENSE).
