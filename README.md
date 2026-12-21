# ProofShift

**A night shift for your code-quality backlog.**

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=duongnq2798_proofshift&metric=alert_status)](https://sonarcloud.io/project/overview?id=duongnq2798_proofshift)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node >=22.18](https://img.shields.io/badge/node-%3E%3D22.18-brightgreen.svg)](package.json)

ProofShift is a crew of AI agents that works through a repository's SonarQube backlog while you sleep. Tirion makes every change, and nothing merges unless the repo's own tests and the SonarQube PR quality gate both pass. In the morning you get a report of what shipped, what it refused and why, and what went wrong.

## In 30 seconds

The long run of 2026-12-21, three target repos, as the morning report states it:

> **8 crew runs, shift 8h13m, of which 4h22m working (53%), 3h50m idle · 60 PRs merged · 57 Sonar issues closed · 2 merges did not close their issues · 1 merge unknown · 69 refused · 0 still open · 3 resolved upstream · no crashes · $4.75 + unknown**

- Morning report: [`morning-report.md`](runs/2026-12-21/morning-report.md) and [`morning-report.html`](runs/2026-12-21/morning-report.html).
- Target repos and their public SonarQube projects:
  - ProofShift itself: [GitHub](https://github.com/duongnq2798/proofshift) · [SonarQube](https://sonarcloud.io/project/overview?id=duongnq2798_proofshift)
  - Timber: [GitHub](https://github.com/duongnq2798/timber-nightshift-target) · [SonarQube](https://sonarcloud.io/project/overview?id=duongnq2798_timber-nightshift-target)
  - Express: [GitHub](https://github.com/duongnq2798/express-nightshift-target) · [SonarQube](https://sonarcloud.io/project/overview?id=duongnq2798_express-nightshift-target)

## For judges: where to find the evidence

- **Tirion and SonarQube**
  - Tirion made every source change, from the written prompts in [`prompts/`](prompts/). See [How it was built](#how-it-was-built).
  - Sonar issues were fixed in public PRs: [ProofShift](https://github.com/duongnq2798/proofshift/pulls?q=is%3Apr), [Timber](https://github.com/duongnq2798/timber-nightshift-target/pulls?q=is%3Apr), [Express](https://github.com/duongnq2798/express-nightshift-target/pulls?q=is%3Apr). Numbers are in [Results](#results).
  - ProofShift's own `main` passes its SonarQube quality gate: see the badge above and the [gate API](https://sonarcloud.io/api/qualitygates/project_status?projectKey=duongnq2798_proofshift).
- **Omega**
  - The four roles: Triage's Omega agents, their handoffs and approval policy, and the Omega workflow that runs each issue. See [How it works](#how-it-works) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#the-omega-pieces).
  - Checkpoints, so finished work is never repeated: [Safe to pull the plug](#safe-to-pull-the-plug).
  - The unattended run of 6h30m (run 7 in the report's receipt) and its record: [`ledger.jsonl`](runs/2026-12-21/ledger.jsonl) and [`morning-report.md`](runs/2026-12-21/morning-report.md).
- **The two tools together**
  - Every change goes through Tirion.
  - Nothing merges until the behavior gate and the SonarQube PR gate both pass: [Key features](#key-features).
  - The crew reads SonarQube results (issues, gate status, complexity) and acts on them. See [Integrations](#integrations).
- **Would a real team leave it running?**
  - Refusals with reasons: [What it refuses, and why](#what-it-refuses-and-why).
  - Independent checks: [`docs/evidence/independent-checks-2026-12-21.md`](docs/evidence/independent-checks-2026-12-21.md).
  - The honest failures: [What went wrong, and how we fixed it](#what-went-wrong-and-how-we-fixed-it).

## What is ProofShift?

- **What it is.** A program that runs overnight on a repository. It is a crew of four roles that read a SonarQube backlog, ask Tirion to fix issues one at a time, and merge only what passes two checks.
- **What it does.** It takes open SonarQube issues, such as a `.sort()` without a compare function. It opens one pull request per issue and merges it when the checks pass. For everything else it writes down why it left the issue alone.
- **Who would use it.** Teams with a SonarQube backlog that nobody has time for. Maintainers of open-source repos who want the small, mechanical fixes done safely.
- **Why it exists.** Teams do not let an AI refactor their code unattended, and their fears are fair. ProofShift is built to answer those fears with checks and records, not with trust.

## The problem

Timber's first SonarQube analysis had 69 open issues: 13 bugs and 39 code smells among them. Nobody has a free week to clear that list by hand. Nobody wants an AI to rewrite it overnight either. Three fears are fair:

- **It changes behavior.** A "clean" fix can break what the code did. ProofShift merges only after the repo's own checks pass on the change. A check whose baseline already fails (`no-regression`) must not get worse.
- **It duplicates work.** Several agents or retries fix the same thing twice. ProofShift keeps one live record per Sonar issue, one worktree and one branch per record, and rebases on the current `main` before it merges.
- **It cannot say what it refused.** ProofShift refuses by policy and writes every refusal, with its reason, into a morning report. The report also lists what went wrong.

## Our solution

- **Every change is checked twice.** The repo's own tests (the behavior gate) and the SonarQube PR quality gate must both pass before a merge.
- **A refusal always has a reason.** The reason is written to the ledger and shown in the morning report.
- **You can pull the plug at any moment.** Kill the process, start it again, and it carries on without repeating work.
- **One record, one branch and one PR per issue.** Nothing is fixed twice.
- **A morning report you can check.** Every number in it has a source you can open.

## How it works

![ProofShift system architecture](docs/diagrams/system-architecture.png)

*The whole system on one page. Follow the arrows from the SonarQube backlog on the left, through the four roles and Tirion, to the ledger and the morning report on the right.*

The crew has four roles:

- **Scout** reads the to-do list: the open issues in the SonarQube backlog. It keeps one record per issue and skips files you told it to leave alone.
- **Triage** decides what is safe to touch, and says why. Each issue goes to the fixer, to a human, or is skipped.
- **Fixer** asks Tirion to make the change in a private copy of the repo (a git worktree). Tirion is a coding agent that works from a written task.
- **Verifier** checks the result twice before anything merges: the repo's own tests, then the SonarQube PR quality gate.

In Omega terms, only Triage is built from Omega agents, with handoffs and an approval policy. The other three roles are steps of one Omega workflow that runs each issue and saves a checkpoint after every step. Tirion runs under Omega's subagent supervisor. A cheap model or plain rules make the Triage choice, and no step of the workflow calls a model.

![How one issue travels](docs/diagrams/issue-flow.png)

*One issue's decisions from top to bottom. Notice the two gates before "merge", the loop back to Tirion after a failure, and the refusal exits that all end in a written reason.*

Two gates decide a merge:

- The behavior gate runs the repo's lint, typecheck and tests on the change.
- The SonarQube gate then checks that the new code adds no bug, smell or vulnerability.
- If a gate fails, the failure goes back to Tirion as feedback for one retry. A second failure refuses the issue ("retries exhausted").
- An issue can also be refused earlier. It always carries a reason.

They are two gates because they answer different questions. The SonarQube gate says the new code is cleaner, and says nothing about behavior. The behavior gate says the behavior did not change: the repo's lint, typecheck and tests, and for Timber a silhouette gate on two monuments.

On Timber, PR #4 passed `verify_cpu` and still failed the Sonar gate once. For a check that already fails on the base (`chua-mot-cot` has 8 defects), `no-regression` still blocks a change that adds one.

| Term | Plain meaning |
| --- | --- |
| SonarQube backlog | The list of issues SonarQube found in the code: bugs, code smells and vulnerabilities. |
| Quality gate | SonarQube's pass or fail verdict. For a pull request it says whether the new code is clean. |
| Behavior gate (`verify_cpu`) | The repo's own commands (lint, typecheck, tests) that must pass on the change. |
| Worktree | A second checkout of the repo, so each issue is fixed in its own folder. |
| Pull request | A proposed change on GitHub. The crew opens one per issue. |
| Ledger | An append-only file (`runs/<date>/ledger.jsonl`) with one line for every event. |
| Morning report | The Markdown and HTML summary built from the ledger and a fresh check of SonarQube and GitHub. |
| Refused with a reason | An issue the crew did not change, with the rule that stopped it written next to it. |
| Pull-the-plug | Killing the process at any moment. On restart the crew checks reality and resumes. |

## Architecture

The six diagrams are in [`docs/diagrams/`](docs/diagrams/README.md). The first two are above. The other four follow.

![One fix, start to merge](docs/diagrams/sequence-one-fix.png)

*The same journey as one issue, in time order, as calls between the crew, its checkpoint and ledger, Tirion, GitHub and SonarQube. Notice that the crew writes its state before it acts.*

This is the "How one issue travels" story with the callers named. The crew saves state first, so a kill between two calls can be recovered.

![One issue's lifecycle](docs/diagrams/issue-lifecycle.png)

*The per-issue state machine. Notice the one retry after a failed gate, the refusal after the second failure, and the operator's `requeue` as the only way out of a refusal.*

These are the states in `src/state.ts`. The crash-safety section below says what a restart does in each of them.

![Where the report's numbers come from](docs/diagrams/data-flow.png)

*Where each number in the morning report comes from: checkpoints, the append-only ledger, and a live re-check of SonarQube and GitHub. Notice that a fact the report cannot read is printed as "unknown".*

The report is rebuilt from records and live reads, never from memory. That is why every number can be checked.

![Modules and the Omega piece each layer uses](docs/diagrams/component-architecture.png)

*The modules in `src/`, grouped in six layers, and the Omega piece each layer uses. Notice that only the roles layer uses agents and handoffs, and only for Triage.*

The six layers are listed under [Project structure](#project-structure).

**Where it runs.** ProofShift is one Node process on one machine, plus the `tirion` command-line tool it starts. There is no server and no database. It calls SonarQube Cloud, GitHub (through `gh`), the model provider behind Tirion and Triage, and, only from the report, an optional Discord webhook. There is no separate deployment diagram because there is nothing more to deploy.

For the code-level detail, read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/diagrams/README.md`](docs/diagrams/README.md).

## Key features

- **Two gates before every merge.** The repo's own checks (`verify_cpu`) and the SonarQube PR quality gate must both pass. This catches both a change in behavior and new code smells. You get a merge you can defend.
- **Refusal with reasons.** Files in `refuse_paths`, security rules, retries that ran out, and issues fixed elsewhere are refused with a reason. The route to a human (`needs_human`) has an Omega `requireApproval` policy that nobody approves overnight, so it stays blocked. You get a list of what needs you, not a surprise.
- **Crash-safe resume.** A key per issue, one checkpoint file per issue and a reconcile step at start mean a killed run resumes without repeating work. You can stop the machine at any time.
- **One live record per issue.** If a file changes after an issue was queued, the older record is retired ("superseded") and its PR is closed with a comment. If SonarQube no longer lists the issue, the record is retired as "resolved upstream". One Sonar issue has one live record at a time.
- **A pinned merge.** The merge runs `gh pr merge --squash --match-head-commit <verified head>`. A commit that was never checked cannot slip in.
- **The morning report.** Markdown and HTML from one document: what shipped, what was refused, what broke, before and after numbers, and a receipt. A fact it cannot read says "unknown".
- **The budget ceiling.** `budget_usd` caps the night. Tirion's cost is read from each result file, and the crew stops starting issues at the ceiling.
- **`--stay`.** The crew stays on shift until `--hours` is up and waits for the next scout when the backlog is empty. The idle time is logged and the report separates it from work time.

## Results

### The long run of 2026-12-21

Report: [`morning-report.md`](runs/2026-12-21/morning-report.md) ([HTML](runs/2026-12-21/morning-report.html)). Ledger: [`ledger.jsonl`](runs/2026-12-21/ledger.jsonl). The report was regenerated after the self-fix run (run 8), so it has 8 crew runs. Its headline:

> **8 crew runs, shift 8h13m, of which 4h22m working (53%), 3h50m idle · 60 PRs merged · 57 Sonar issues closed · 2 merges did not close their issues · 1 merge unknown · 69 refused · 0 still open · 3 resolved upstream · no crashes · $4.75 + unknown**

- **Who merged what.** Counting the rows of the report's "What shipped" table: 36 PRs on Timber, 22 on Express and 2 on ProofShift.
- **The long run.** Run 7 started at 09:35 and ended at 16:05 (6h30m) when the deadline came. Runs 1 to 6 and run 8 were shorter; the receipt in the report lists all eight.
- **Cost.** 113 Tirion runs. 109 Omega triage calls cost $0.41 (model triage). Tirion cost $4.34 for the runs whose cost is known, plus 40 runs with no result file, which the budget counted at $0.25 each.
- **Working and waiting.** Of the time the crew was up, 51% was working and 49% waiting on SonarQube. The wall-clock wait was 2h09m; summed over PRs it was 5h27m.

Before → after, per target. "After" is SonarQube's latest analysis of the base branch when the shift ended. Merges that SonarQube had not analysed yet are not in it.

**Timber**

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 68957 | 69059 | +102 |
| bugs | 7 | 5 | -2 |
| vulnerabilities | 17 | 12 | -5 |
| code_smells | 32 | 3 | -29 |
| cognitive_complexity | 6401 | 6455 | +54 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | D | unchanged |
| security_rating | D | D | unchanged |
| Quality gate (base branch) | OK | OK | unchanged |

**ProofShift (our own repo)**

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 15993 | 17958 | +1965 |
| bugs | 1 | 0 | -1 |
| vulnerabilities | 1 | 1 | 0 |
| code_smells | 0 | 1 | +1 |
| cognitive_complexity | 1354 | 1494 | +140 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | A | better |
| security_rating | B | B | unchanged |
| Quality gate (base branch) | ERROR | OK | better |

**Express**

| Measure | Before | After | Change |
| --- | --- | --- | --- |
| ncloc | 16192 | 16193 | +1 |
| bugs | 10 | 0 | -10 |
| vulnerabilities | 39 | 37 | -2 |
| code_smells | 24 | 12 | -12 |
| cognitive_complexity | 847 | 847 | 0 |
| sqale_rating | A | A | unchanged |
| reliability_rating | D | A | better |
| security_rating | E | E | unchanged |
| Quality gate (base branch) | unknown | ERROR | unknown |

The ProofShift "before" gate is ERROR because of a bug that one of our own fix commits added earlier (see "2026-12-20" below). Express's "before" gate is unknown because the first measure of that target failed with a network error.

**The crew fixed its own code (run 8).** This story shows the system checking itself.

1. Tirion's own P12v build added a regex that SonarQube flagged as S8786 (`src/report-document.ts`).
2. Nobody edited it by hand.
3. On 2026-12-21 at 21:49 the crew ran on its own repo (run 8, 2m49s). Triage routed the S8786 to the fixer, and refused the S4036 in `src/verify.ts` as needing a human.
4. Tirion replaced the regex with a small loop.
5. The behavior gate passed 3/3 and the Sonar PR gate passed.
6. [ProofShift PR #19](https://github.com/duongnq2798/proofshift/pull/19) merged, and Sonar closed the issue.

**Independent checks.** After the run, the operator checked the results outside the crew. The full write-up is [`docs/evidence/independent-checks-2026-12-21.md`](docs/evidence/independent-checks-2026-12-21.md).

- **Fresh clones.** Each target's `main` was cloned fresh and its `verify_cpu` commands were run. Express and Timber passed. ProofShift passed lint and typecheck. One test of 742 timed out at 5045 ms against a 5000 ms limit while the machine was busy with a Tirion build. It passed three times on its own, and the full suite passed 742 of 742 on a rerun.
- **Regex fuzz.** The 25 regex PRs on Timber (#14–#43) were compared old against new on seeded random inputs. In total 28 checks and 18,400,000 cases ran, and 26 checks had no differences. The two that differ are edge cases: #24 (`readMonumentNames`, a blank trailing `vi:` or `en:` line) and #41 (`loadEnvFile`, a lone `\r`, `\u2028` or `\u2029` in a value).
- **Real data.** The same script ran the old and new parsers on all 7 real YAML files in the Timber repo (21 source blocks): 0 differences.
- **Files.** Script: [the script, at commit `ad47106`](https://github.com/duongnq2798/proofshift/blob/ad47106/docs/evidence/regex-fuzz-2026-12-21.mjs). Output: [`regex-fuzz-2026-12-21-result.txt`](docs/evidence/regex-fuzz-2026-12-21-result.txt).

**Express's base branch gate is red.** Every Express PR passed its own Sonar gate, and still the gate of `main` turned red.

- SonarCloud ignores duplication conditions while new code is under 20 lines. Each PR changed 1 or 2 lines, so each PR gate passed.
- The S2871 comparators landed inside test blocks that upstream Express had already duplicated.
- When PR #22 took `main`'s new code from 19 to 21 lines, the condition applied and the gate turned red (`new_duplicated_lines_density` 12.0 > 3).
- We did not change the gate.
- Since P12v, the morning report shows each target's base branch gate and puts a red one first under "Needs you".

**Two merges the report words with care.**

- **Express PR #24 (S4649).** Tirion's run ended with `attempt_failed` (exit 1), but it had already made a commit. That commit passed both gates and merged. The diff is correct: it adds a `sans-serif` fallback font in `examples/search/public/index.html`.
- **Issue `89002a6a99`** (Express, S2871 in `test/app.router.js`, merged as PR #3) did not call Tirion in the long run. Its branch already held Tirion's commit from attempt 1 (`429362ba`, with the issue-key trailer). That commit passed verify and merged.

**Timber's cognitive complexity went up** (6401 → 6455 in the table above). Most of the increase comes from regex rewrites that replaced one-line regexes with small loops. The per-PR Δ column in the report shows this.

### 2026-12-20

On the first real day, 13 crew runs and 1h33m of work merged 25 PRs and closed 22 Sonar issues. Two targets that day: our own repo and the Timber target. The day also holds the three real plug-tests (see "Safe to pull the plug").

Reports: [`morning-report.md`](runs/2026-12-20/morning-report.md), [`morning-report.html`](runs/2026-12-20/morning-report.html). The older day-by-day detail is below, and nothing in it is deleted.

<details>
<summary>2026-12-20 in detail: headline, runs, project A (ProofShift) and project B (Timber)</summary>

Ledger: [`ledger.jsonl`](runs/2026-12-20/ledger.jsonl) (1681 lines). Two targets that day: our own repo (project A) and the Timber target (project B).

Headline, copied from the report:

> **13 crew runs, 1h33m of work · 25 PRs merged · 22 Sonar issues closed · 1 merge did not close its issue · 2 redundant merges · 17 refused · 39 still open · 1 resolved upstream · 3 crashes at 16:37, 16:47 and 16:58, resumed cleanly · $2.29 + unknown**

This is the headline as the report reads now, after P12n, P12p and P12q.

- The version generated on 2026-12-20 (commit `3ee7d09`) read "23 Sonar issues fixed (25 PRs merged, 2 of them duplicate no-ops) · 17 refused · 39 still open · 1 resolved upstream", with the rest the same.
- The very first version said "19 Sonar issues fixed (21 PRs merged, 2 of them duplicate no-ops)", and the first version of this README copied it.
- The operator later checked every merged record against SonarQube, and those counts were wrong (see the corrected counts below).

The 13 runs:

- Runs 1–7 are the crew runs on both targets. Runs 8–13 are the three real plug-tests.
- Runs 8, 10 and 12 were killed on purpose with SIGKILL (the "3 crashes"), and runs 9, 11 and 13 are the restarts.
- Run 13 ended with a signal from the plug-test's own shutdown. Runs 1 and 2 were stopped by hand with SIGINT because of P12a and P12b.
- The 1h33m is the sum of the runs. The first event to the last event spans 5h41m, and the time down after the three crashes adds up to 13 s.
- Triage was rule-based (81 calls), so it cost $0. The report counts 45 Tirion runs. Tirion cost $2.29 for the runs whose cost we know, plus 4 runs whose cost is unknown (before the P12a fix).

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

- The crew merged PRs #1–#10, #12, #15 and #16 (13 PRs). #4 (+2 −2) and #9 (+7 −1) were **redundant**: #3 and #8 had already closed the same Sonar issues (in the analyses at 04:45:50Z and 04:58:18Z), but neither PR has an empty diff. So **11 Sonar issues were closed**.
- It closed #11, #13, #14 and #17 with a comment (superseded or stale base) and kept their branches. 0 PRs were open at the end.
- Cognitive complexity went up. Some of it comes from the Sonar fixes themselves (the per-PR change in the report goes up to +5). The P12a–P12c fix commits also landed on `main` the same day, and `ncloc` grew from 10334 to 12554.

**2026-12-21.**

- The quality gate on `main` went **ERROR** after the push of P13d: the analysis of `a2b580a` (`new_reliability_rating` 4) found one new bug, `typescript:S2871` (`.sort()` without a compare function) at `src/report.ts:87`, in `readAllLedgers`. That line was last changed by the P12q fix commit `ec64bcf`.
- Our own fix commits (P12a–P12q) are built by Tirion and pushed to `main` directly, without a crew PR and its Sonar PR gate, so only the main-branch gate caught it.
- Run 4 fixed it: PR #18 passed both gates and the crew merged it, and the analysis of `4a3936e` has gate **OK** again.
- In total the crew had merged 14 PRs on this repo (#1–#10, #12, #15, #16, #18) and closed 12 Sonar issues at that point. PR #19, the self-fix above, came later that day. Cognitive complexity went up from 1039 to 1354, mostly from the P12d–P12q code.

Check it: [SonarQube project](https://sonarcloud.io/project/overview?id=duongnq2798_proofshift), [gate API](https://sonarcloud.io/api/qualitygates/project_status?projectKey=duongnq2798_proofshift), [GitHub PRs](https://github.com/duongnq2798/proofshift/pulls?q=is%3Apr).

#### Project B: `duongnq2798/timber-nightshift-target` (the Timber target)

SonarQube Cloud project `duongnq2798_timber-nightshift-target`, automatic analysis, default gate. Four short runs (`--max-issues 3` each) merged PRs #2–#9. The three real plug-tests (above) merged PRs #10–#13, all `typescript:S8786`.

- On 2026-12-20 that is 12 PRs, #2–#13: 5 × `typescript:S2871` (an explicit compare function on a `.sort()` of strings) and 7 × `typescript:S8786` (regexes rewritten without super-linear backtracking).
- PR #5 (+1 −1) changed the regex in `src/lib/facts.ts:13`, but SonarQube kept that issue open. PR #17 on 2026-12-21 closed it (`closeDate` 2026-12-20T22:52:31Z, the analysis of `b28d7433`).
- So the 2026-12-20 report says "25 PRs merged · 22 Sonar issues closed · 1 merge did not close its issue · 2 redundant merges". Before P12n it said "23 Sonar issues fixed".
- With the first 2026-12-21 runs, the crew had merged 16 PRs on Timber (#2–#17) and **closed 15 Sonar issues**. PR #1 on that repo is a manual spike from 2026-12-19, not the crew's.

The operator checked every merged record against SonarQube: all 29 merged records' Sonar issues are now `CLOSED/FIXED`.

| Measure | Before (first analysis) | After (analysis of `b28d743`, after #17) |
| --- | --- | --- |
| Open issues | 69 | 52 |
| Bugs | 13 | 6 |
| Code smells | 39 | 29 |
| Cognitive complexity | 6365 | 6407 |
| Reliability | D | D |
| Gate | OK | OK |

This table is the analysis of `b28d743`, after #17. It replaces the earlier `08393a4` table.

- Reliability is D before and D after; other bugs remain.
- Cognitive complexity went up a little: the explicit comparators, the digit-grouping loop and the hand-written parser in #17 add branches. We say so rather than hide it.

One more caveat on these numbers:

- The Morning Report counts `67c304cffc` (`S2871`, `source-scraper/src/report.ts:117`) as refused, because it was generated before P12g. SonarQube later showed no `S2871` left in that file: PR #9 had already fixed it.

Operator review of the regex PRs: each keeps the same results.

- For #5 the captures differ only by whitespace that `parseFacts` trims (checked on all 57 real fact lines).
- For the later ones the operator compared old and new behavior: #10 (`slugify`) on 1.5 million random inputs, 0 differences; #11 and #12 on 400,000 random inputs each, 0 differences.
- #13 trims the capture on the next line, the same as #7.

Independent fresh-clone checks of the Timber target passed every `verify_cpu` command at `7ed6dc8` (after the first Timber run) and again at `08393a4` (after 8 merged PRs), with the same numbers both times. They are: root lint, typecheck and tests; model-builder 73 tests, orchestrator 595, source-scraper 32, texture-pipeline 124; the `chua-mot-cot` silhouette gate at its baseline of 8 defects (no regression) and `khue-van-cac` with 0 defects. A third check, on a fresh clone of `b28d743` (after #17), gave the same results.

Check it: [SonarQube project](https://sonarcloud.io/project/overview?id=duongnq2798_timber-nightshift-target), [GitHub PRs](https://github.com/duongnq2798/timber-nightshift-target/pulls?q=is%3Apr).

**Triage mode.**

- All the runs on 2026-12-20 used `--triage rules`, because no `ANTHROPIC_API_KEY` was set. The Omega Triage agent, its handoffs and the `needs_human` approval policy ran, but a deterministic rule provider made the choices, not a model.
- The report shows "81 calls, rule-based, $0, no model tokens".
- Model triage (`claude-haiku-5-5`) ran first on 2026-12-21: 9 decisions, $0.04 across both targets (run 3 on Timber made 7 of them for $0.03; run 4 on our own repo made 2; see below). The later runs of that day used it for 109 calls in all (receipt above).

</details>

<details>
<summary>2026-12-21: the first model-triage run (runs 1–4)</summary>

Report: [`morning-report.md`](runs/2026-12-21/morning-report.md). Ledger: [`ledger.jsonl`](runs/2026-12-21/ledger.jsonl). Targets: Timber (runs 1–3) and our own repo (run 4). The headline as regenerated after run 4, before the later runs:

> **4 crew runs, 21m00s of work · 5 PRs merged · 5 Sonar issues closed · 19 refused · 35 still open · no crashes · $0.34 + unknown**

- The report's receipt then showed Triage `model`: 9 Omega triage calls, $0.04, 26,211 tokens; 9 Tirion runs. The ledger had 420 lines.
- When SonarQube or GitHub cannot be reached while the report is built, a merge's result says `unknown` and a warning is printed; the report does not guess. This happened twice on 2026-12-21 on a network error, and generating the report again fixed it.

**Run 1 (05:23).**

- Started from a shell without `~/.local/bin` on `PATH` (operator error). `tirion` was not found, so `b38cc46019` and `079306f9a3` were refused after "attempts" that never started.
- The budget charged $0.25 for each of the 4 attempts. An operator note in the ledger says so. This led to P12l.

**Run 2 (05:31).**

- The P12l preflight was checked live first. With `tirion` not on `PATH`, the crew printed `preflight: tirion not runnable`, exited 1, and no checkpoint changed.
- The two keys were then requeued with `--retriage`. Run 2 merged #14 and #15, which had older `fixer` decisions, but Triage was never asked about the requeued keys. This led to P12m.

**Run 3 (05:42), after P12m: the first real model-triage run** (`--triage model`, `claude-haiku-5-5`).

- 7 decisions: 6 `fixer`, 1 `needs_human`. The Omega spend ledger metered $0.03 and 20,564 tokens for the 7 calls.
- The `needs_human` was `S4036` in `orchestrator/src/executors.ts:459`. The model's reason: the bare `make` lookup depends on `PATH`, and fixing it means choosing an absolute path or a trusted-`PATH` policy, which is a security and deployment decision. Rule-based triage had also sent the earlier `S4036` record there.
- 5 of the 7 issues had been queued on earlier runs and never triaged, because of the P12m bug.
- Run 3 merged #16 (`S2871`, `orchestrator/src/vlm-views.ts`) and #17 (`S8786`, `src/lib/facts.ts`). The other 4 `fixer` issues were still queued.
- Before run 3, Scout retired the two requeued keys as superseded, because #14 and #15 had changed the file. The same Sonar issues were queued under new keys and triaged by the model.

**Run 4 (06:31), on our own repo** (`--target proofshift --triage model --max-issues 1`).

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

</details>

## What it refuses, and why

Refusal reasons are written to the ledger and listed in the morning report under "What we refused to touch".

| Rule | When | Real example (from `runs/2026-12-20/morning-report.md`) |
| --- | --- | --- |
| `refuse_paths` | The file matches a glob in the target's config. Scout refuses it before any model runs. | `S6505` in `.github/workflows/ci.yml` (Timber): "the file matches refuse_paths in the config" |
| `needs_human`, next to a refused path | The file sits in the directory a `refuse_paths` entry names. | `S2871` in `model-builder/src/hypergraph.ts` (Timber): "needs a human: rules: next to a refused path" |
| `needs_human`, security | `typescript:S4036` (PATH) outside `test/` and `scripts/`, or a VULNERABILITY above MAJOR. | `S4036` in `src/verify.ts` (our own repo): "needs a human: rules: S4036 (PATH) outside test/ and scripts/". `S5443` in `scripts/build-og-card.mjs` (Timber): "CRITICAL vulnerability needs a human" |
| Retries exhausted | Both Tirion rounds (`max_retries_per_issue`) failed the behavior gate or the Sonar gate. | Three `S2871` issues in Timber's `source-scraper/src/report.ts` ended `retries exhausted`. The refusal was wrong; see "What went wrong" below. |
| Superseded | The file changed after the issue was queued, so Scout queued a newer record for the same Sonar issue. The older record is retired, its PR is closed with a comment, and its branch is kept. | `S8786` in `src/tirion.ts`: PRs #11, #13 and #14 closed as superseded. |
| Resolved upstream | SonarQube no longer lists the issue, so there is nothing to fix. | `S2310` in `src/git.ts`: PR #17 closed, "resolved upstream: no longer open in SonarQube". |

The auth, crypto, CI and deployment rules in `src/triage-rules.ts` also send an issue to `needs_human`. Each issue gets one final outcome in the report, however many records it had: fixed, refused, still open or resolved upstream.

## Safe to pull the plug

The crew can be killed at any moment and must neither repeat work nor lose it.

- Each issue has a key, made from the Sonar issue, the file and the file's content. The same change on the same code always has the same key.
- The crew saves one checkpoint file per issue, and Omega saves a workflow checkpoint after every step.
- When the crew starts again, a reconcile step compares each saved record with git, GitHub and SonarQube. The work carries on from there.
- A commit that carries the issue's key proves Tirion already finished, so Tirion is not run twice.

The long reconcile table, the state machine and the file formats are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#crash-safety).

**The pull-the-plug test.** `npm run plug-test` starts the crew, kills the process group with SIGKILL when an issue enters a chosen state (`--at TIRION_RUNNING|LOCAL_VERIFIED|PR_OPEN|SONAR_PENDING`, or a random state from `--seed`), restarts it and checks four things. They are: no duplicate work, resumed and not restarted, ledger intact, every issue finished. It writes a Markdown report. Two kinds of record exist: fixture mode and real.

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

<details>
<summary>Why the first two say FAIL</summary>

The verdict was wrong, not the crew.

- GitHub's squash-merge commit on `main` copies the `ProofShift-Key` trailer, and the verdict counted it as a second attempt for the same key (fixed in [P12i](prompts/P12i-plug-verdict-squash.md), `63eb2dd`).
- After that fix, the verdict still counted the same squash commit twice, once from the rebased branch's history (fixed in [P12j](prompts/P12j-plug-verdict-dedupe.md), `b0dea95`).
- In both runs the behavior was right: one branch and one PR per key, and no repeated Tirion call.
- The third run, after both fixes, passes. Its "Issues finished" line reads "3 of 2" because the plug-test's own shutdown killed the restarted crew's next issue (`b38cc46019`) during `setup`, and it was counted as a refusal (fixed in [P12k](prompts/P12k-setup-signal.md), `16fcf7e`).

</details>

These are three kill-and-resume records for three states. What is still untested for real is in [Limits](#limits).

## What went wrong, and how we fixed it

We list the failures because a night run you cannot trust is not worth running, so the honesty is the point. Each one has a task prompt in [`prompts/`](prompts/) and a fix commit in `git log`.

- The first real day found seven pipeline bugs and one config bug.
- The real plug-tests found four more (P12h–P12k), and the first 2026-12-21 runs found four more (P12l–P12o).
- Regenerating the 2026-12-20 report on a later day found two (P12p, P12q).
- The long run found two (P12t, P12u), and its morning report found a third (P12v).

<details>
<summary>The full table: every row, P12a–P12v and the config row</summary>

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
| [P12t](prompts/P12t-sandbox-roots-and-transient-errors.md) | P12r moved Express worktrees outside the sandbox root (`worktree_dir`). Every Express Tirion run was refused before it started and charged $0.25 of phantom budget, until the budget stopped the night. Now each target's sandbox covers its worktrees, a run that never started costs $0 and is not an attempt, the ledger says why a Tirion run failed, and network errors are retried. | `224a699` (`fix(tirion): sandbox covers worktree_dir; …`) |
| [P12u](prompts/P12u-happy-eyeballs-timeout.md) | Frequent `fetch failed` during the long run (`retrying SonarQube request … after: fetch failed`, some records out of retries). The cause was Node's 250 ms happy-eyeballs attempt timeout on this network path (`ETIMEDOUT` after about 1 s), hidden behind `fetch failed`. Fixed by a 2 s attempt timeout (`PROOFSHIFT_CONNECT_ATTEMPT_MS` overrides it), and retry and failure lines now carry `error.cause`. Measured: 2/14 failures before, 0/20 after. | `2db3b70` (`fix(net): 2s happy-eyeballs attempt timeout; …`) |
| [P12v](prompts/P12v-report-wait-union-and-base-gate.md) | The 2026-12-21 morning report showed "-26% working, 126% waiting", because Sonar wait was summed over PRs that waited at the same time. It also did not show that Express's base branch gate had turned red (new-code duplication: SonarCloud skips duplication conditions under 20 new lines, so every PR gate passed while `main` crossed 20 lines). Now the report shows the wall-clock wait (2h08m at the time, 51% / 49%), with the sum on a separate row. It also shows each target's base branch gate before and after, and flags a red one under Needs you. | `e6b9b74` (`fix(report): wall-clock Sonar wait; base branch quality gate before/after and in Needs you`) |
| evidence | The operator's regex fuzz script was committed to `main` in `ad47106`. It has to contain the old super-linear regexes in order to compare old and new behavior, so SonarQube flagged it with 28 new issues: 26 `S8786`, plus a BLOCKER `S2189` and a MAJOR `S5850` in its own comparison helpers. That turned `main`'s quality gate red (`new_reliability_rating` 5), and CI's `npm run lint` also failed on two unused parameters. The operator removed the script from `main`. The gate and the analysis scope were not changed. | `427a409` |

</details>

Runs 1 and 2 on our own repo were stopped by hand because of P12a and P12b. The operator notes in the report say so.

**Express's base branch gate went red even though every PR gate passed.** SonarCloud ignores duplication conditions while new code is under 20 lines. The S2871 comparators landed inside test blocks that upstream Express had already duplicated. When PR #22 took `main`'s new code from 19 to 21 lines, the gate turned red (`new_duplicated_lines_density` 12.0 > 3). We did not change the gate. Since P12v, the report shows each target's base branch gate and puts a red one first under "Needs you".

**Honest notes.**

- **Express PR #24 (S4649).** Tirion's run ended with `attempt_failed` (exit 1), but it had already made a commit. That commit passed both gates and merged. The diff is correct: it adds a `sans-serif` fallback font in `examples/search/public/index.html`.
- **Issue `89002a6a99`** did not call Tirion in the long run. Its branch already held Tirion's commit from attempt 1 (`429362ba`, with the issue-key trailer). That commit passed verify and merged.
- **Timber's cognitive complexity went up** (6401 → 6455). Most of the increase comes from regex rewrites that replaced one-line regexes with small loops.
- **The 2026-12-20 report cannot be regenerated exactly.** See [Limits](#limits).
- **The operator's own evidence file, not the crew, is what turned `main`'s gate red.** The regex fuzz script (`ad47106`) added 28 Sonar issues, and the operator removed it in `427a409`.

**Triage mode.** The 2026-12-20 runs used `--triage rules` because no `ANTHROPIC_API_KEY` was set. The Omega Triage agent, its handoffs and the approval policy ran, but a deterministic rule provider made the choices. Model triage (`claude-haiku-5-5`) ran on 2026-12-21 (see [Results](#results)).

## Technology stack

| Area | What | Why we chose it |
| --- | --- | --- |
| Runtime | Node >= 22.18 and TypeScript (ESM) | One language for the crew, the CLI and the report, with types checked by `tsc`. |
| Agents | Omega `@future-agi/omega-core` 1.5.0 | It gives the Triage agents and handoffs, the per-issue workflow with checkpoints, the subagent supervisor for Tirion and the spend ledger. |
| Code changes | Tirion, on the `anthropic` profile with `claude-sonnet-5-5` | A coding agent that edits files from a written task and can run unattended with `fail-on-ask`. |
| Triage model | `claude-haiku-5-5`, or `--triage rules` | A small model is enough to read one issue and choose a route. The rule provider needs no key. |
| Code quality | SonarQube Cloud | It is the source of the backlog, the PR quality gate and the measures. Public projects are readable without a token. |
| Repos and PRs | GitHub and `gh` | `gh` does branches, PRs, closing and the pinned merge with one tool. |
| Storage | JSON checkpoints and an append-only JSONL ledger | There is no database, because these files survive a `kill -9` and anyone can read them. |
| Config and validation | YAML and zod | A readable config file, checked with clear error messages. |
| Tests and lint | Vitest, ESLint, `tsc` | `npm test`, `npm run lint` and `npm run typecheck` run in CI on every push. |
| Notifications | An optional Discord webhook, from the report | A morning ping with the headline and the "Needs you" list. |

## Getting started

**Prerequisites.**

- Node >= 22.18, `git`, the [GitHub CLI](https://cli.github.com/) (`gh`) logged in, and `tirion` on your `PATH`. The crew checks that `tirion --version` runs before it starts.
- **Safety note:** use a GitHub token that can push branches and merge PRs on **your own fork** of the target, never on a repo you do not own.
- A public SonarQube Cloud project is readable without a token. Set `SONAR_TOKEN` for a private one.
- The target needs automatic analysis (or CI analysis) so that SonarQube analyses PRs.

**Install.**

```sh
npm install
cp .env.example .env     # then fill in the values; .env is git-ignored
```

**Environment variables.** The names in `.env.example`; the values stay in `.env`.

| Name | Use |
| --- | --- |
| `GITHUB_TOKEN` | GitHub access for `gh` |
| `SONAR_TOKEN` | optional; public SonarQube Cloud projects are readable without it |
| `TIRION_BUILD_PROVIDER_PROFILE`, `TIRION_BUILD_BASE_MODEL` | Tirion's model provider and model |
| `TIRION_VORTEX_TOKEN`, `TIRION_VORTEX_CLOUD`, `TIRION_VORTEX_ORGANIZATION`, `TIRION_VORTEX_PROJECT` | Vortex, if you connect it to Tirion |
| `ANTHROPIC_API_KEY` | the Triage model (`claude-haiku-5-5`) for `--triage model` |

**Configuration.** A minimal `proofshift.yml`. See [`proofshift.example.yml`](proofshift.example.yml) for the example and [`proofshift.yml`](proofshift.yml) for the real one.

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

**First, a dry run.** It runs Scout, Triage and the planner, prints the plan and touches neither git nor Tirion. `--triage rules` needs no model key.

```sh
npm run crew -- --config proofshift.yml --target myrepo --dry-run --triage rules
```

**Then a real run** with rule-based Triage (no model key needed): 7 hours at most, at most 3 issues.

```sh
npm run crew -- --config proofshift.yml --hours 7 --target myrepo --max-issues 3 --triage rules
```

**Then the plug-test, the report, `requeue` and `note`.**

```sh
# pull-the-plug test (add --fixture for fakes instead of the real services)
npm run plug-test -- --config proofshift.yml --target myrepo --issues 3

# morning report -> runs/<date>/morning-report.md and .html
npm run report -- --date 2026-12-21

# the operator's way out of REFUSED: back to QUEUED, attempt reset to 0
npm run crew -- requeue <key> [<key>...] --reason "why" --retriage

# record why something happened, without rewriting the ledger
npm run crew -- note --about <ISO time> "why run 1 was stopped"
```

`--triage model` is the default and needs `ANTHROPIC_API_KEY`. `--stay`, `fixer_test`, `worktree_dir` and the other flags and config keys are explained in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

**Development commands.**

```sh
npm test
npm run lint
npm run typecheck
```

## Project structure

```text
src/       the crew, its roles, the services it calls and the report (TypeScript)
test/      unit tests, one or more files per module (Vitest)
scripts/   the plug-test, the report and fixture helpers
prompts/   the written task prompts that Tirion built this repo from (P01 to P13f)
runs/      real crew runs only: ledgers, morning reports, real plug-test records
docs/      the spec, diagrams, evidence, ARCHITECTURE.md and DEVELOPMENT.md
```

The six layers of `src/`, as in the component diagram:

1. **Commands**: `cli.ts`, `config.ts`, `requeue.ts`, `note.ts`. The entry point, the config and the operator commands.
2. **Crew loop**: `crew.ts`, `planner.ts`, `state.ts`, `reconcile.ts`, `retire.ts`. The order of a night, the state machine and the restart logic.
3. **Roles**: `scout.ts`, `triage.ts`, `workflow.ts`, `verify.ts`. Triage uses Omega agents and handoffs. The workflow runs the per-issue steps with Omega checkpoints.
4. **Tools and services**: `tirion.ts`, `sonar.ts`, `git.ts` (git and `gh`), `retry.ts`. Tirion runs under Omega's subagent supervisor and `LocalSandbox`.
5. **Records**: `store.ts`, `crew-log.ts`, `budget.ts`. Checkpoints, the ledger and the spend budget (Omega's spend ledger).
6. **Report**: `report.ts` and 13 `report-*.ts` files. They read the records and re-check SonarQube and GitHub.

The full module list is in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#the-modules-of-src).

## Integrations

ProofShift has no HTTP API of its own. It talks to these services:

| Integration | How we connect | What we use it for | Auth |
| --- | --- | --- | --- |
| SonarQube Web API | HTTPS `fetch` to `https://sonarcloud.io` (`src/sonar.ts`) | Main calls: `/api/issues/search` (the backlog), `/api/qualitygates/project_status` (PR and base branch gate), `/api/project_pull_requests/list` (which commit a PR analysis belongs to), `/api/measures/component` (measures and complexity), `/api/project_analyses/search` (latest analysed commit), `/api/rules/show` (rule text for the prompt) | None for public projects; `SONAR_TOKEN` as a bearer token for private ones |
| GitHub through `gh` | The `gh` command-line tool, run without a shell (`src/git.ts`) | Clone, open, view, list, close and merge pull requests; the merge is pinned to the verified head | `gh` login; `GITHUB_TOKEN` |
| The Tirion CLI | `tirion --prompt` as a subprocess under Omega's `SubagentSupervisor` (`src/tirion.ts`) | Every code change, in one worktree per issue | The `TIRION_BUILD_*` variables, passed through an allowlist |
| The Anthropic model for Triage | Omega's `AnthropicMessagesProvider` (`src/triage.ts`) | `claude-haiku-5-5` reads one issue and chooses `fixer`, `needs_human` or `skip` | `ANTHROPIC_API_KEY` |
| Discord webhook | One HTTPS POST from the report (`src/report.ts`), only when you pass `--discord-webhook-env NAME` | The headline and the "Needs you" list | The webhook URL, in the environment variable you name |

Error handling: network calls retry, and a cause is logged. A fact the report cannot read prints "unknown", never a guess.

## Security and reliability

Each item below exists in the code, in the file named.

- **Tirion gets an environment allowlist.** Only `TIRION_BUILD_*`, `TIRION_VORTEX_*`, `HOME`, `PATH` and `TIRION_HOME` reach it, and its sandbox does not inherit the rest (`src/tirion.ts`, `buildTirionEnv` and `createTirionSandbox`).
- **Tirion cannot wait for a human.** It runs with `--prompt-permission-mode fail-on-ask`, so a command that needs approval fails (`src/tirion.ts`, `buildTirionArgs`).
- **`refuse_paths`.** A file that matches a glob in the target's config is refused before any model runs (`src/config.ts`, `isRefusedPath`; `src/scout.ts`).
- **Security rules go to `needs_human`, behind the approval policy.** `S4036` outside `test/` and `scripts/`, a VULNERABILITY above MAJOR, and auth, crypto, CI and deployment areas (`src/triage-rules.ts`); the `requireApproval` handoff policy keeps that route blocked (`src/triage.ts`).
- **The diff-scope check.** The fix may change only the file with the issue and the test files of its package. Anything else refuses the issue (`src/git.ts` `assertDiffScope`, `src/crew-context.ts` `allowedPathsFor`, `src/workflow.ts` `checkScope`).
- **The merge is pinned to the verified head.** `gh pr merge --squash --match-head-commit <sha>` (`src/git.ts`, `mergePr`).
- **Atomic checkpoint writes.** A temp file, fsync, then rename, so a reader sees the old file or the new one, never half of one (`src/store.ts`, `src/workflow.ts`).
- **The append-only ledger.** One JSON line per event, fsynced; a torn last line is skipped on read (`src/store.ts`, `Ledger`).
- **The budget ceiling.** The crew stops starting issues once the spend reaches `budget_usd` (`src/budget.ts`, `src/crew.ts`).
- **SIGINT and SIGTERM handling.** The first signal stops new work and lets the issue in flight finish. A second one exits at once, and reconcile picks the issue up on the next start (`src/cli.ts`).
- **Secrets.** `.env` is git-ignored (`.gitignore`) and no secrets are in the repo. The Discord error messages never carry the webhook URL (`src/report.ts`).

## Roadmap

### Completed

- The crew loop with Scout, Triage, the planner and the per-issue Omega workflow, and the two gates before every merge.
- Crash-safe resume: keys, checkpoints, reconcile, three real plug-tests and three fixture records.
- The morning report in Markdown and HTML, with a base branch gate per target.
- Model triage with `claude-haiku-5-5`, including the `needs_human` approval policy.
- Three targets (ProofShift, Timber and Express) and one unattended run of 6h30m.
- Independent checks of the long run, and six diagrams.

### In progress

- The hackathon submission: the demo video and the posts.

### Planned

None of these is done.

- Running issues in parallel.
- Measuring model-triage quality over a full night.
- Real kill tests at `GATE_PASSED`, `PR_OPEN` and during the merge itself.
- A PR gate for ProofShift's own fix commits.
- Saving the Sonar facts each report uses, so old reports can be regenerated.

## How it was built

- **Tirion** made every source change, from the written prompts in [`prompts/`](prompts/) (P01–P13f). The `fix(typescript:…)` commits on `main` were made by ProofShift itself, through Tirion, and merged by the crew.
- **Omega** runs the crew.
- **Claude Code** (Anthropic) was the operator's assistant. It wrote the task prompts, started and watched the runs, ran the independent checks (fresh-clone verify, regex fuzz, Sonar checks), and drew the six diagrams in [`docs/diagrams/`](docs/diagrams/README.md) with its diagram-design skill. It also wrote the spec ([`docs/SPEC.md`](docs/SPEC.md), in Vietnamese), ran the spikes, and made the `config(timber)` fix and the run-evidence commits. It did not write source code. Commits made with Claude Code carry a `Co-Authored-By: Claude` trailer.

The tools:

- **Tirion** is the main build tool.
- **Claude Code** is the operator's assistant.
- **SonarQube Cloud**: the backlog, the PR quality gate and the measures.
- **Omega** (`@future-agi/omega-core`): the Triage agents, the per-issue workflow, the Tirion supervisor and the spend budget.
- **GitHub CLI** (`gh`): branches, PRs, closing and merging.

See also [`PRIOR-WORK.md`](PRIOR-WORK.md).

## ProofShift and Vortex

Vortex fixes the issues that Tirion's own change creates, inside one run. ProofShift does what Vortex does not: it takes an existing backlog and runs for hours, isolates each issue in its own worktree, blocks merges on behavior, refuses by policy, survives crashes, tracks a budget and writes a report. The two can work together: the `TIRION_VORTEX_*` variables let Tirion use Vortex inside the fix step.

## Limits

- **Model triage ran on 2026-12-21, and its quality is not measured.** The receipt shows 109 Omega triage calls on that day. The operator read the first decisions, and nothing more has been measured.
- **ProofShift's own fix commits go to `main` without a PR gate.** One of them added a Sonar bug (`S2871` at `src/report.ts:87`), which the main-branch gate caught and the crew fixed in PR #18. One of them also added the `S8786` that the crew fixed in PR #19.
- **Per-PR gates can each pass while the base branch fails.** This happened on Express: see [Results](#results).
- **Old reports cannot be regenerated exactly.** SonarCloud keeps one analysis per day once a day has passed. Regenerating the 2026-12-20 report now would turn 13 verdicts into "unknown", so the committed version is the record.
- **Regenerating a report needs the machine that ran the crew.** The report reads the checkpoints in `.proofshift/checkpoints/`, which is git-ignored, so a fresh clone does not have them. Running `npm run report -- --date 2026-12-21` on a fresh clone gave a different headline: "unknown Sonar issues closed", 74 refused instead of 69, and 15 resolved upstream instead of 3. The committed report is the record.
- **Real kill-and-resume is recorded for three states only.** `TIRION_RUNNING`, `SONAR_PENDING` and `LOCAL_VERIFIED` (see the real plug-test above). Not yet tested for real: a kill at `GATE_PASSED` or `PR_OPEN`, a kill during the merge itself, and a kill on a target other than Timber. The three fixture-mode records all kill at `TIRION_RUNNING` too, so those states rest on unit tests of reconcile only. The first two real records also carry a FAIL verdict from a verdict bug, so only the third is a clean PASS.
- **Tirion's sandbox cannot run tests that `git push` to a local bare repo** (`Invalid cross-device link`). That is why `fixer_test` exists. Our own config excludes two test files from the fixer's check; the behavior gate runs the full suite outside the sandbox.
- **The cost of some Tirion runs is unknown.** 4 early runs ran before the P12a fix, and 40 runs on 2026-12-21 left no result file, and the budget counted $0.25 for each. The operator's note on the 08:17 run says its 37 unknown-cost runs never reached a model.
- **One issue at a time.** There is no parallelism, so a night is slow. On 2026-12-20, 40 Tirion runs and 25 merged PRs took 1h17m of crew time.
- **One long run.** Run 7 on 2026-12-21 (6h30m, three targets) is the only run of that length. Before it, the longest single crew run was 29 minutes.
- **Mostly two kinds of mechanical fix on Timber** (`S2871`, `S8786`), chosen by `priority_rules`. On 2026-12-21 some other rules were fixed too (see the report). Most of Timber's backlog is untouched.
- **The behavior gate is only as strong as the repo's checks.** For the regex PRs we also read the diffs by hand, and the operator compared old and new behavior on random inputs (see [Results](#results)).
- **Triage by rules is crude.** It refuses by directory (everything next to a refused path), not by what the change would do.
- **A SonarQube lag can cost a round.** The Sonar analysis of a merge arrives after the merge, so the report's numbers can trail reality.
- Our own `proofshift.yml` refuses `.env*` and `package-lock.json`; a real team must pick its own `refuse_paths`.

## Contributing

- Open an issue to discuss a change.
- Keep `npm test`, `npm run lint` and `npm run typecheck` green.
- Source changes in this repo are written as a prompt in [`prompts/`](prompts/) and built with Tirion.
- The steps are in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#how-changes-are-made-here).

## License and credits

MIT. See [`LICENSE`](LICENSE). Prior work is listed in [`PRIOR-WORK.md`](PRIOR-WORK.md).

Key dependencies, from [`package.json`](package.json):

- `@future-agi/omega-core` 1.5.0
- `yaml` ^2.9.1 and `zod` ^4.6.7 at run time
- `typescript` ^6.0.3, `vitest` ^5.1.2, `eslint` ^10.17.0, `typescript-eslint` ^8.76.0, `tsx` ^4.23.16 and `@types/node` ^26.6.12 for development

Credits:

- Tirion, the coding agent that made every change.
- SonarQube (Sonar), for the backlog, the gates and the measures.
- Omega (Future AGI), which runs the crew.
- The Timber and Express target repos: [`timber-nightshift-target`](https://github.com/duongnq2798/timber-nightshift-target) and [`express-nightshift-target`](https://github.com/duongnq2798/express-nightshift-target). Express is Express v5.3.0, MIT, copied to our account.
