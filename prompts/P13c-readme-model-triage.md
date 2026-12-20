# P13c — README: the first model-triage run, corrected counts, P12l–P12o

Follow `AGENTS.md`. Edit only `README.md`. Every number below was checked by the operator against the ledger, SonarQube Cloud, GitHub or an independent fresh clone. Do not add numbers that are not here. Keep the README's plain, factual tone.

## Facts

**Run on 2026-12-21** (report: `runs/2026-12-21/morning-report.md`; headline "3 crew runs, 17m58s of work · 4 PRs merged · 4 Sonar issues closed · 18 refused · 35 still open · no crashes · $0.28 + unknown").

- **Run 1 (05:23).** Started from a shell without `~/.local/bin` on `PATH` (operator error). `tirion` was not found, so `b38cc46019` and `079306f9a3` were refused after "attempts" that never started, and the budget charged $0.25 for each of the 4 attempts. An operator note in the ledger says so. This led to P12l.
- **Run 2 (05:31).** The P12l preflight was checked live first. With `tirion` not on `PATH`, the crew printed `preflight: tirion not runnable`, exited 1, and no checkpoint changed. The two keys were then requeued with `--retriage`. Run 2 merged #14 and #15, which had older `fixer` decisions, but Triage was never asked about the requeued keys. This led to P12m.
- **Run 3 (05:42), after P12m. This is the first real model-triage run** (`--triage model`, `claude-haiku-5-5`).
  - 7 decisions: 6 `fixer`, 1 `needs_human`.
  - The Omega spend ledger metered $0.03 and 20,564 tokens for the 7 calls.
  - The `needs_human` was `S4036` in `orchestrator/src/executors.ts:459`. The model's reason: the bare `make` lookup depends on `PATH`, and fixing it means choosing an absolute path or a trusted-`PATH` policy, which is a security and deployment decision. Rule-based triage had also sent the earlier `S4036` record there.
  - 5 of the 7 issues had been queued on earlier runs and never triaged, because of the P12m bug.
  - Run 3 merged #16 (`S2871`, `orchestrator/src/vlm-views.ts`) and #17 (`S8786`, `src/lib/facts.ts`). The other 4 `fixer` issues are still queued.
  - Before run 3, Scout retired the two requeued keys as superseded, because #14 and #15 had changed the file. The same Sonar issues were queued under new keys and triaged by the model.
- **Gates for #14–#17.** All 4 passed the Sonar PR gate, and the behavior gate passed in no-regression mode (9 → 9 defects).
- **Cognitive complexity of `src/lib/facts.ts`.** #17 took it from 6 to 12: it replaced a regex with a hand-written parser.

**Corrected counts.** The operator checked every merged record against SonarQube. All 29 merged records' Sonar issues are now `CLOSED/FIXED`. Three Sonar issues were merged twice, and none of those PRs has an empty diff, so "duplicate no-ops" was wrong (fixed in P12n):

- Project A: #4 (+2 −2) and #9 (+7 −1) came after #3 and #8 had already closed the same Sonar issues (by the analyses at 04:45:50Z and 04:58:18Z). The report now calls them **redundant**. Project A still has 13 PRs merged and 11 Sonar issues closed.
- Timber: #5 (+1 −1, 2026-12-20) changed the regex in `src/lib/facts.ts:13`, but Sonar kept the issue open. #17 closed it (`closeDate` 2026-12-20T22:52:31Z, the analysis of `b28d7433`). The 2026-12-20 report now says "25 PRs merged · 22 Sonar issues closed · 1 merge did not close its issue · 2 redundant merges". Before P12n it said "23 Sonar issues fixed".
- Timber in total: 16 crew PRs merged (#2–#17), **15 Sonar issues closed**. PR #1 is still the manual spike.

**Timber on SonarQube**, analysis of `b28d743` (after #17), compared with the first analysis:

| Measure | Before | After |
| --- | --- | --- |
| Open issues | 69 | 52 |
| Bugs | 13 | 6 |
| Code smells | 39 | 29 |
| Cognitive complexity | 6365 | 6407 |
| Reliability | D | D |
| Gate | OK | OK |

This replaces the `08393a4` table and the sentence "we have no newer numbers".

**Independent check of `b28d743`.** On a fresh clone:
- root lint, typecheck and tests pass;
- package tests pass: model-builder 73, orchestrator 595, source-scraper 32, texture-pipeline 124;
- the `chua-mot-cot` silhouette gate has 8 defects, the same as the baseline;
- `khue-van-cac` has 0 defects.

**Operator behavior review of #14–#17.**
- **#14:** same language. The rewrite only moves the optional `[]` group, and its capture was unused.
- **#15** (`^\s+` → `^[ \t]+`, with the `m` flag):
  - identical on all 7 real blocks of `source-scraper/SOURCES/khue-van-cac/sources.yaml`;
  - identical on 300,000 random blocks indented with spaces and tabs;
  - differs only when indentation uses other whitespace (` `, `\v`, `\f`), which YAML does not allow for indentation. Say so plainly: the model's triage reason ("without changing what matches") holds for valid YAML only.
- **#16:** `localeCompare` versus the default sort on 200,000 random sets of paths shaped like Timber's run directories (`runs/<slug>/<runId>/…/photos`), with 0 order differences. No real `orchestrator/runs` directory exists to test, because it is git-ignored.
- **#17:**
  - the new parser matches the old regex on all 754 lines of the three real fact files;
  - it matches on 3,000,000 structured random lines, 2,249,914 of which the old regex accepts;
  - 0 differences.

**New fixes (task prompt, then fix commit):**

| Prompt | Problem | Fix commit |
| --- | --- | --- |
| P12l | A missing `tirion` binary was counted as failed attempts (2 issues refused, $1.00 charged for runs that never started). Now a preflight stops the crew before it touches anything. A Tirion that never started is not an attempt. `crew requeue … --retriage` lets Triage decide again. | `d123c09` |
| P12m | At start-up the crew scouted but did not triage, so newly queued and retriaged issues waited behind older decisions for 30 minutes, or for the whole of a short run. | `3086750` |
| P12n | The daily report listed earlier days' merges and called the wrong PR a "duplicate no-op". Now each merge is classified by the Sonar analysis that closed its issue. | `1442597` |
| P12o | "Merged on earlier days" also counted later days. | `e50bbe5` |

## Changes to make

1. **Real results.** Add a short `### 2026-12-21: first model-triage run` subsection with the run facts above. Update the Project A paragraph (redundant, not duplicate no-ops) and the Project B paragraph: 16 PRs, 15 Sonar issues closed, the #5/#17 story, the new Sonar table, the independent check and the behavior review of #14–#17.
2. **What went wrong.** Change the intro count to include these. Add the 4 rows (P12l–P12o) to the table, with links to `prompts/` like the other rows. Mention the operator `PATH` error in the P12l row's problem, as above.
3. **Triage mode paragraph.** Say that model triage has now run once on a real target: 7 decisions, $0.03. Remove the claim that no real run used a model.
4. **Limits.** Replace "Model triage has not run on a real night" with this: model triage has run on one short real run (7 decisions), not a full night; its quality is not yet measured beyond the operator reading each decision. Update the Timber bullet: 52 issues open at `b28d743`.
5. **Run it yourself.** Add `--retriage` to the requeue line. Add one sentence: the crew checks that `tirion --version` runs before it starts.
6. Fix every other place that still says "duplicate no-op(s)" or "23 Sonar issues fixed".

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck` (they must still pass). Commit only `README.md`, with `docs(readme): first model-triage run, corrected merge counts, P12l–P12o (P13c)`. Do not push.
