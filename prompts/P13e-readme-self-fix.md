# P13e — README: a build broke our own gate, and the crew fixed it

Follow `AGENTS.md`. Edit only `README.md`. Every fact below was checked by the operator. Do not add numbers that are not here.

## Facts

- After the P13d push, the Project A analysis of `a2b580a` turned the quality gate **ERROR** (`new_reliability_rating` 4). It found one new bug: `typescript:S2871` (`.sort()` without a compare function) at `src/report.ts:87`, in `readAllLedgers`. That line was last changed by the P12q fix commit `ec64bcf`.
- How it got in: our own fix commits (P12a–P12q) are built by Tirion and pushed to `main` directly. They do not go through a crew PR and its Sonar PR gate. The main-branch gate caught it.
- **Run 4 on 2026-12-21 (06:31), on our own repo:** `--target proofshift --triage model --max-issues 1`.
  - Scout queued 2 issues and model triage made 2 decisions:
    - `fixer` for the `S2871`;
    - `needs_human` for `S4036` at `src/verify.ts:120`. The model's reason: the bare `bash` lookup through `PATH` in a login shell; fixing it means an absolute shell path or a `PATH`-hardening policy, a portability and security decision. This is the same outcome rule-based triage gave on 2026-12-20.
  - Tirion's fix cost $0.05. PR #18 passed the Sonar PR gate and the behavior gate (3/3 commands), and the crew merged it.
  - The change sorts ledger folder names that match `YYYY-MM-DD` with `localeCompare`. For such names the order is the same as before.
  - The analysis of `4a3936e` (after #18): gate **OK**, bugs 0, reliability A, security B, 1 open issue (the `S4036`), cognitive complexity 1354, `ncloc` 15993.
- Report for 2026-12-21, as regenerated: **4 crew runs, 21m00s of work · 5 PRs merged · 5 Sonar issues closed · 19 refused · 35 still open · no crashes · $0.34 + unknown**. Its receipt shows Triage `model`: 9 Omega triage calls, $0.04, 26,211 tokens; 9 Tirion runs. The ledger has 420 lines.
- Totals:
  - Project A: 14 crew PRs merged (#1–#10, #12, #15, #16, #18), 12 Sonar issues closed.
  - Timber: unchanged (16 PRs, 15 closed).
  - Model triage across both targets on 2026-12-21: 9 decisions (7 `fixer`, 2 `needs_human`), $0.04.
- When SonarQube or GitHub cannot be reached while the report is built, a merge's result says `unknown` and a warning is printed. The report does not guess. This happened twice today on a network error, and generating the report again fixed it.

## Changes

1. In `### 2026-12-21: first model-triage run`:
   - replace the quoted headline with the one above;
   - add a **Run 4** bullet with the facts above;
   - fix the ledger line count if one is given;
   - change "7 decisions, $0.03" wherever it describes the whole day to "9 decisions, $0.04". Keep "7 decisions, $0.03" where it describes run 3 only.
2. In the Project A section, add one short paragraph with the 2026-12-21 state: the gate went ERROR because of a fix commit pushed to `main`, PR #18, the gate OK again at `4a3936e`, and 14 PRs and 12 Sonar issues closed in total. Say plainly that cognitive complexity went up from 1039 to 1354, mostly from the P12d–P12q code.
3. In Limits, add one bullet: ProofShift's own fix commits go to `main` without a PR gate. One of them added a Sonar bug, which the main-branch gate caught and the crew fixed in PR #18. Update the model-triage limit to "two short real runs, 9 decisions".
4. Update the "Triage mode" paragraph's numbers to match (9 decisions, $0.04 on 2026-12-21).
5. Change nothing else.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only `README.md`, with `docs(readme): our own gate went red after a fix commit; the crew fixed it in PR #18 (P13e)`. Do not push.
