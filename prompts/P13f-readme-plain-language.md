# P13f: a README a newcomer understands in a minute, plus ARCHITECTURE.md and DEVELOPMENT.md

## Goal

Someone who has never heard of ProofShift opens the repo: a judge, a developer, a possible user. In 30 to 60 seconds they should know:
- what ProofShift is;
- what problem it solves;
- how it works;
- what it really did.

In five minutes a developer should know how to run it and where the code lives.

The current README is accurate, but it opens with function names, flags and file paths. It also lacks the long run of 2026-12-21. Keep every fact. Tell the story in plain language. Move deep technical detail into two new documents:
- `docs/ARCHITECTURE.md`, for how it works inside;
- `docs/DEVELOPMENT.md`, for how to work on it.

This is documentation only. Do not touch `src/`, `test/`, `scripts/`, `proofshift.yml`, `runs/` or `docs/diagrams/`.

## Inputs you must read

Use the real numbers. Never invent a number, and never round one differently from its source.

- **The current `README.md`.** Every fact, table and link in it must still exist afterwards, in the README, `docs/ARCHITECTURE.md` or `docs/DEVELOPMENT.md`.
- **`runs/2026-12-21/morning-report.md`.** The long three-target run. Copy its headline line exactly, character for character, and use its per-target Before → after numbers.
- **`runs/2026-12-20/morning-report.md`**, for the earlier day.
- **`proofshift.yml`**, for the three targets, and **`proofshift.example.yml`**, **`.env.example`**, **`package.json`** (scripts, dependencies, Node version) for "Getting started".
- **`docs/evidence/independent-checks-2026-12-21.md`**, plus the fuzz script and its output next to it.
- **`docs/diagrams/README.md`**, which lists six diagrams. Each one has a `.png` (embed this one), a `.svg` and an `.html` source. Do not change them.
- **`src/` itself**, for every technical claim in `docs/ARCHITECTURE.md`. Name the file for each claim.

## Get the Omega story exactly right

Judges score Omega use, so this must be precise. Do not call Scout, Fixer or Verifier "Omega agents".
- **Triage** is the only part built from Omega agents: `createOmega` and `agent` in `src/triage.ts`.
  - The `triage` agent must call `omega_handoff` once, to `fixer`, `needs_human` or `skip`.
  - A `handoffPolicies` entry with `requireApproval: true` keeps the `needs_human` route blocked overnight.
- **The per-issue steps** are one Omega workflow (`src/workflow.ts`):
  - built with `defineWorkflow`, `toolStep`, `tool` and `outputStep`;
  - run by `AgentWorkflowRunner` on an `OmegaRuntime` with a `ToolRegistry`;
  - the steps are `prepare → fix → verify → pr → gate → merge`;
  - it writes a checkpoint per issue (`.proofshift/checkpoints/<key>.omega.json`);
  - no step calls a model.
- **Tirion** runs under Omega's `SubagentSupervisor`, with `createShellSubagentProfile`, `LocalSandbox` and `FileSubagentSessionStore`. `sweepStaleSessions` runs at start (`src/tirion.ts`).
- **The budget** uses Omega's `createSpendBudgetLedger` and `createSpendBudgetedModelProvider` (`src/budget.ts`).
- **"Scout", "Fixer" and "Verifier" are roles.** They are names for parts of the code and labels on ledger events. They are not Omega agents.
  - In plain words: "a crew of four roles". Triage is a set of Omega agents. The other three are steps of one Omega workflow.

**Retries.** `max_retries_per_issue` is 2. A failed gate counts one attempt. The issue is retried once, and the second failure refuses it ("retries exhausted"); see `nextAfterFailure` in `src/state.ts`. Say "one retry", not "two retries".

## README structure (in this order)

Short paragraphs, bullet lists, tables only where they help. Every image has a one- or two-sentence caption in italics just under it that says what to notice.

1. **Hero.**
   - `# ProofShift`, then one bold tagline line: "A night shift for your code-quality backlog."
   - Real badges only:
     - the SonarQube Cloud quality gate badge for `duongnq2798_proofshift` (`https://sonarcloud.io/api/project_badges/measure?project=duongnq2798_proofshift&metric=alert_status`), linking to the project overview;
     - a static MIT license badge;
     - a static "node >=22.18" badge.
   - One paragraph, at most three sentences: "ProofShift is a crew of AI agents that works through a repository's SonarQube backlog while you sleep. Tirion makes every change, and nothing merges unless the repo's own tests and the SonarQube PR quality gate both pass. In the morning you get a report of what shipped, what it refused and why, and what went wrong."
   - Then the **"In 30 seconds"** block:
     - the 2026-12-21 headline, quoted exactly;
     - links to that morning report (`.md` and `.html`), the three target repos and their public SonarQube projects.
   - **No demo video line and no placeholder of any kind.** The operator adds the video link at submission.
2. **"For judges: where to find the evidence"**, the list described in the facts section below.
3. **"What is ProofShift?"** Answer four questions in plain words, a short paragraph or bullets each:
   - what it is;
   - what it does;
   - who would use it (teams with a SonarQube backlog nobody has time for, and maintainers of open-source repos);
   - why it exists.
4. **"The problem".** Use a concrete example, not slogans. Timber's first SonarQube analysis had 69 open issues, and the current README gives that number. Then the three fair fears, from the current README's "The problem":
   - it changes behavior;
   - it duplicates work;
   - it cannot say what it refused.
5. **"Our solution".** What the user gets, one line each:
   - every change is checked twice;
   - a refusal always has a reason;
   - you can pull the plug at any moment;
   - one record, one branch and one PR per issue;
   - a morning report you can check.
6. **"How it works".**
   - `![ProofShift system architecture](docs/diagrams/system-architecture.png)` with a caption.
   - The four roles in everyday language, one short paragraph each:
     - **Scout** reads the to-do list (the SonarQube backlog).
     - **Triage** decides what is safe to touch, and says why.
     - **Fixer** asks Tirion to make the change in a private copy of the repo.
     - **Verifier** checks the result twice before anything merges.
   - One sentence that states the Omega facts above in plain words.
   - `![How one issue travels](docs/diagrams/issue-flow.png)` with a caption, then 4–6 plain sentences on:
     - the two gates;
     - the one retry;
     - refusal with a reason.
   - A small **glossary** table, one plain sentence per term:
     - SonarQube backlog
     - quality gate
     - behavior gate (`verify_cpu`)
     - worktree
     - pull request
     - ledger
     - morning report
     - refused with a reason
     - pull-the-plug
7. **"Architecture".** Embed the other four diagrams, each with a caption and one or two sentences that link it to the text:
   - `![One fix, start to merge](docs/diagrams/sequence-one-fix.png)`;
   - `![One issue's lifecycle](docs/diagrams/issue-lifecycle.png)`;
   - `![Where the report's numbers come from](docs/diagrams/data-flow.png)`;
   - `![Modules and the Omega piece each layer uses](docs/diagrams/component-architecture.png)`.

   Then a short **"Where it runs"** paragraph:
   - one Node process on one machine, plus the `tirion` CLI it starts;
   - no server and no database;
   - it calls SonarQube Cloud, GitHub (through `gh`), the model provider behind Tirion and Triage, and, only from the report, an optional Discord webhook.

   Say there is no separate deployment diagram because there is nothing more to deploy. Link `docs/ARCHITECTURE.md` and `docs/diagrams/README.md`.
8. **"Key features".** 6–8 features. For each: what it does, why it helps, and what the user gets, in one to three lines. Only features that exist in `src/`:
   - the two gates;
   - refusal with reasons, including `requireApproval` on `needs_human`;
   - crash-safe resume;
   - one live record per issue (superseded, resolved upstream);
   - the pinned merge (`--match-head-commit`);
   - the morning report;
   - the budget ceiling;
   - `--stay`.
9. **"Results".**
   - Lead with the 2026-12-21 long run: the headline, then a Before → after table per target from the report.
   - Then the self-fix story and the independent checks, both from the facts section.
   - Then the Express base branch gate, in plain words.
   - Then one short paragraph on 2026-12-20.
   - Older day-by-day detail goes inside `<details><summary>…</summary>` blocks. Do not delete it.
10. **"What it refuses, and why".** Keep the table, with shorter wording.
11. **"Safe to pull the plug".**
    - Three or four plain sentences: a key per issue, checkpoints, reconcile on restart, no duplicate work.
    - Then the real plug-test table, and the fixture-mode records.
    - The long reconcile table and the state details go to `docs/ARCHITECTURE.md`, with a link.
12. **"What went wrong, and how we fixed it".**
    - A one-sentence intro saying the honesty is the point.
    - The full table inside `<details>`. Include every row, P12a–P12v and the config row.
    - The honest notes from the facts section.
13. **"Technology stack".** A table: area | what | why we chose it. Explain each choice in one line:
    - runtime: Node and TypeScript;
    - agents: Omega `@future-agi/omega-core` 1.5.0;
    - code changes: Tirion, on the `anthropic` profile with `claude-sonnet-5-5`;
    - triage model: `claude-haiku-5-5`, or `--triage rules`;
    - code quality: SonarQube Cloud;
    - repos and PRs: GitHub and `gh`;
    - storage: JSON checkpoints and an append-only JSONL ledger. There is no database, because these files survive a `kill -9` and anyone can read them;
    - config and validation: YAML and zod;
    - tests and lint: Vitest, ESLint, `tsc`;
    - notifications: an optional Discord webhook, from the report.

    Do not add rows for things the project does not have (frontend, database, blockchain).
14. **"Getting started".** In this order:
    - prerequisites;
    - install;
    - environment variables (a table of the names in `.env.example`, with no values);
    - configuration (the minimal `proofshift.yml`, and links to the example and real files);
    - **first a dry run** (`--dry-run`, no git and no Tirion);
    - then a real run with `--triage rules` (no model key needed);
    - then the plug-test, the report, `requeue` and `note`;
    - then development commands (`npm test`, `npm run lint`, `npm run typecheck`).

    Use only commands that exist in `package.json` and `src/cli.ts`, with code blocks marked `sh` or `yaml`. Keep the safety note: use a token for **your own fork**. Move the long paragraph of extra flags (`--stay`, `fixer_test`, `worktree_dir`, …) to `docs/DEVELOPMENT.md`, and link to it.
15. **"Project structure".** A short tree of the top-level folders (`src/`, `test/`, `scripts/`, `prompts/`, `runs/`, `docs/`), one line each. Then the six layers of `src/` from the component diagram, one line each. Link `docs/DEVELOPMENT.md` for the full module list.
16. **"Integrations".** There is no HTTP API of our own. Give a table: integration | how we connect | what we use it for | auth.
    - SonarQube Web API (name the main endpoints);
    - GitHub through `gh`;
    - the Tirion CLI;
    - the Anthropic model for Triage;
    - the Discord webhook.

    Then two sentences on error handling:
    - network calls retry, and a cause is logged;
    - a fact the report cannot read prints "unknown", never a guess.
17. **"Security and reliability".** Only mechanisms that exist in `src/`, each with its file:
    - Tirion gets an environment allowlist;
    - `--prompt-permission-mode fail-on-ask`;
    - `refuse_paths`;
    - security rules go to `needs_human`, behind the approval policy;
    - the diff-scope check;
    - the merge is pinned to the verified head;
    - atomic checkpoint writes (temp file, fsync, rename);
    - the append-only ledger;
    - the budget ceiling;
    - SIGINT/SIGTERM handling;
    - `.env` is git-ignored and no secrets are in the repo.

    Claim nothing that is not implemented.
18. **"Roadmap"**, with three headings:
    - **Completed:** what the ledger and the code show.
    - **In progress:** the hackathon submission (demo video and posts).
    - **Planned:** items taken from "Limits", worded as not done:
      - running issues in parallel;
      - measuring model-triage quality over a full night;
      - real kill tests at `GATE_PASSED`, `PR_OPEN` and during the merge;
      - a PR gate for ProofShift's own fix commits;
      - saving the Sonar facts each report uses, so old reports can be regenerated.
19. **"How it was built".**
    - Tirion made every source change, from the written prompts in `prompts/`.
    - Omega runs the crew.
    - Claude Code was the operator's assistant: it wrote the prompts, ran and checked the runs, ran the independent checks, and drew the six diagrams with its diagram-design skill. It did not write source code.
    - Keep the existing tools list.
20. **"ProofShift and Vortex"** and **"Limits"**. Keep them, shortened where they repeat. Add the new limits from the facts section.
21. **"Contributing".**
    - Three or four lines: open an issue, keep `npm test`, `npm run lint` and `npm run typecheck` green.
    - Source changes in this repo are written as a prompt in `prompts/` and built with Tirion.
    - Link `docs/DEVELOPMENT.md`.
22. **"License and credits".**
    - MIT, with a link to `LICENSE`.
    - A link to `PRIOR-WORK.md`.
    - The key dependencies from `package.json`, with versions.
    - Credits to Tirion and SonarQube (Sonar), Omega (Future AGI), and the Timber and Express targets.

## Facts added on the evening of 2026-12-21 (all must appear, in plain words)

**Map the README to how the hackathon scores.** The README should make it easy for a judge to find evidence for each criterion. Keep it factual, with no claims beyond the ledger.
- **Tirion and SonarQube (25 points):**
  - Tirion made every source change.
  - Sonar issues were fixed in public PRs.
  - ProofShift's own `main` gate passes.
- **Omega (25 points):**
  - The four roles: Triage's Omega agents, handoffs and approval policy, and the Omega workflow that runs each issue.
  - Checkpoints, so finished work is never repeated.
  - The 6.5-hour unattended run and its log/ledger.
- **The two tools together (20 points):**
  - Every change goes through Tirion.
  - Nothing merges until the behavior gate and the SonarQube PR gate both pass.
  - The crew reads SonarQube results (issues, gate status, complexity) and acts on them.
- **Would a real team leave it running? (20 points):** the refusals with reasons, the independent checks, and the honest failures.
- **Demo (10 points):** nothing for now; the operator adds the video link at submission.

Use these as a short "For judges: where to find the evidence" list near the top (after "In 30 seconds"), with links. Do not use the word "points" in the README.

**The 2026-12-21 report was regenerated after the self-fix run (run 8).** Copy its current headline exactly from `runs/2026-12-21/morning-report.md`. It now has 8 crew runs and 60 PRs merged.

**Independent checks.** Summarise `docs/evidence/independent-checks-2026-12-21.md` in a few sentences and link to it. The file covers:
- the fresh-clone verify of each `main`, including the load-related timeout on ProofShift and its rerun;
- the regex fuzz: 25 PRs, 28 checks, 18.4 million cases, 26 checks with no differences, and the two edge cases (#24, #41) explained;
- the real-data check.

Also link the fuzz script and its output in `docs/evidence/`.

**Express's base branch gate is red.** Put this in "Results" and in "What went wrong", in plain words:
- Every PR passed its own Sonar gate, but SonarCloud ignores duplication conditions while new code is under 20 lines.
- The S2871 comparators landed inside test blocks that upstream Express had already duplicated.
- When PR #22 took `main`'s new code from 19 to 21 lines, the gate turned red (`new_duplicated_lines_density` 12.0 > 3).
- We did not change the gate.
- Since P12v, the morning report shows each target's base branch gate and puts a red one first under "Needs you".
- List it under "Limits" too: per-PR gates can each pass while the base branch fails.

**P12u and P12v.** Both rows must be in "What went wrong". The current README may already have P12u. Add P12v if it is missing:
- the report showed "-26% working, 126% waiting", because waits of PRs pending at the same time were summed;
- now it shows the wall-clock wait (2h08m at the time, 51% / 49%), with the sum on a separate row;
- the report also shows each target's base branch gate before and after.

**The self-fix story** gets its own short paragraph, because it shows the system checking itself:
1. Tirion's own P12v build added a regex that SonarQube flagged as S8786 (`src/report-document.ts`).
2. Nobody edited it by hand.
3. On 2026-12-21 at 21:49, the crew ran on its own repo (run 8, 2m49s): triage routed the S8786 to the fixer and refused the S4036 in `src/verify.ts` as needing a human.
4. Tirion replaced the regex with a small loop.
5. The behavior gate passed 3/3 and the Sonar PR gate passed.
6. Proofshift PR #19 merged, and Sonar closed the issue.

Link the PR: https://github.com/duongnq2798/proofshift/pull/19

**Honest notes for "What went wrong" or "Results":**
- **Express PR #24 (S4649).** Tirion's run ended with `attempt_failed` (exit 1), but it had already made a commit. That commit passed both gates and merged. The diff is correct: it adds a `sans-serif` fallback font in `examples/search/public/index.html`.
- **Issue 89002a6a99** did not call Tirion in the long run. Its branch already held Tirion's commit from attempt 1 (`429362ba`, with the issue-key trailer). That commit passed verify and merged.
- **Old reports cannot be regenerated exactly.** SonarCloud keeps one analysis per day once a day has passed. Regenerating the 2026-12-20 report now would turn 13 verdicts into "unknown", so the committed version is the record. Say this under "Limits".
- **Timber's cognitive complexity went up** (6401 → 6455 in the 2026-12-21 report's Before → after). Most of the increase comes from regex rewrites that replaced one-line regexes with small loops. The per-PR Δ column shows this.

**How it was built.** Claude Code (Anthropic) was the operator's assistant. It:
- wrote the task prompts in `prompts/`;
- started and watched the runs;
- ran the independent checks (fresh-clone verify, regex fuzz, Sonar checks);
- drew the six diagrams in `docs/diagrams/` with its diagram-design skill.

It did not write source code: Tirion made every source change.

## `docs/ARCHITECTURE.md`

This is the technical companion. Name the `src/` file for every claim.

- **Overview.** Embed the six diagrams again, each with a caption.
- **The crew loop.** The order of a run: preflight → startup (sweep and reconcile log) → `measures_start` → scout → unfinished issues first → triage → loop (`pickNext` → `runIssue`) → `measures_end` → finished.
  - Scout runs again every 30 minutes.
  - `MAX_FAILURES_PER_ISSUE` (2, in memory, per process).
- **The Omega pieces**, with file paths. See "Get the Omega story exactly right" above.
- **The per-step workflow.**
  - What `prepare`, `fix`, `verify`, `pr`, `gate` and `merge` each do.
  - The full Tirion command line.
  - Free reruns: exit 75 or an unknown session, up to 3, not counted.
  - A run that never started is not an attempt.
  - Stale-base rebases (at most 2) and merge passes (at most 3).
- **The state machine.** Every state and allowed transition from `src/state.ts`, with what triggers each one. The one retry. `requeue` is the only way out of REFUSED.
- **Crash safety.**
  - The key (`sha1` of issue key, file path and base blob sha, first 10 hex characters).
  - The deterministic names.
  - The commit trailers.
  - The checkpoint files and their atomic write.
  - The full reconcile table.
  - Note that at start-up reconcile only logs its decisions; the actions run inside each workflow step.
- **Data stores.** A table: path | written by | read by. Cover the ledger, checkpoints, the Omega checkpoint, triage decisions, artifacts, the Tirion result, the subagent session store and the no-regression baselines.
- **Integrations in detail.**
  - The SonarQube endpoints table, with the purpose of each.
  - The `gh` commands.
  - The git operations.
  - The Triage model provider.
  - The report's Discord webhook.
- **Budget mechanics.**
  - The ceiling.
  - Triage spend through the Omega spend ledger.
  - Tirion cost read from each result file; an unknown cost is charged as $0.25.
  - Spend is restored from the day's ledger after a restart.
  - The stop conditions.
- **The report pipeline.**
  - Inputs: the ledgers, the checkpoints of keys in that day's ledger, and live Sonar and GitHub facts.
  - The six sections of the report.
  - Markdown and HTML from one document.
- **Keep the existing mermaid flowchart** from the README here.

## `docs/DEVELOPMENT.md`

This is for someone who wants to change ProofShift.

- **Setup and checks.** `npm install`, then `npm test`, `npm run lint` and `npm run typecheck`.
- **Fixture mode.** `npm run plug-test -- … --fixture` exercises the crash and resume logic with a fake SonarQube, GitHub and Tirion. Name the files.
- **The full module list of `src/`**, grouped in the six layers, one line per file.
- **Every `crew` flag and every config key** that the README does not explain. Move the long paragraph about `--stay`, `fixer_test`, `worktree_dir` and the `tirion --version` preflight here.
- **How to add a target.** The `proofshift.yml` keys, `verify_cpu` modes, and a dry run first.
- **How changes are made here.**
  - Write a prompt in `prompts/`.
  - Build it with `tirion --prompt @prompts/<file>.md`.
  - Check the tests, lint and typecheck.
  - Commit.
- **Diagrams.** Point to `docs/diagrams/README.md` for how to update them.

## Style rules

- **Plain English with short sentences.**
  - Explain every technical term the first time it appears.
  - Prefer an example over an abstraction.
- **Easy to scan.**
  - No paragraph longer than four sentences in the README.
  - Headings in a logical order.
  - Code blocks marked with a language.
- **Numbers.** Every number comes from a file in `runs/`, `docs/evidence/` or the current README. Never estimate.
- **No marketing words** ("revolutionary", "blazing", "seamless", "powerful", "cutting-edge"). Do not claim more than the ledger shows.
- **No placeholders.** No "TODO", "TBD", "coming soon" or "link added at submission" anywhere.
- **Links and images.**
  - Keep all existing links working.
  - Image and link paths are relative.
  - Never link `docs/img/`; it no longer exists.
- **Do not touch** `src/`, `test/`, `scripts/`, `proofshift.yml`, `runs/` or `docs/diagrams/`.

## Check

- `npm run lint`, `npm run typecheck` and `npm test` still pass. This is docs only, so they should.
- **Links.** Every relative link and image in `README.md`, `docs/ARCHITECTURE.md` and `docs/DEVELOPMENT.md` points to a file that exists. Check this with a throwaway script; do not commit it.
- **Placeholders.** `grep -niE "todo|tbd|placeholder|coming soon|added at submission"` finds nothing in the three files.
- **Omega wording.** `grep -n "Omega agent"` finds only sentences about Triage.

Commit message: `docs(readme): newcomer-first README with six diagrams; docs/ARCHITECTURE.md and docs/DEVELOPMENT.md (P13f)`.
