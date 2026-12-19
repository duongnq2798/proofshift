# P10 — The Morning Report

Follow `AGENTS.md`. Read `docs/SPEC.md` section 7. WeMakeDevs judges this report on its own ("clear, useful, honest about what went wrong and fun to read"). Their own tip: *a report that admits what went wrong beats one that only shows the wins.*

**Every number must come from the ledger, the checkpoints or SonarQube measures.** Nothing is typed by hand. If a value is unknown, say "unknown".

## Build `src/report.ts` and `npm run report -- [--date YYYY-MM-DD] [--discord-webhook-env NAME]`

Inputs: `runs/<date>/ledger.jsonl`, `.proofshift/checkpoints/*.json`, and Sonar measures (`ncloc, bugs, vulnerabilities, code_smells, cognitive_complexity, sqale_rating, reliability_rating, security_rating`) captured by the crew at the start and the end of the night. Add `measures_start` / `measures_end` ledger events in the crew if they are missing.

Outputs: `runs/<date>/morning-report.md` and `runs/<date>/morning-report.html`. The HTML is one self-contained page, no external assets or fonts, prints well on A4, works without JavaScript, and has a light/dark `prefers-color-scheme` palette.

Sections, in this order, written like a **night-shift handover note**: short sentences, first person plural ("we"), no hype:

1. **Headline**: one line, e.g. `Night shift 6h41m · 14 fixed & merged · 3 refused · 1 crash at 03:12, resumed cleanly · $3.12`.
2. **Needs you** (at most 3 items, each with a link): PRs waiting, refusals that need a decision, anything that failed oddly.
3. **What shipped**: a table of PR · rule · file · Δ cognitive complexity if known · Sonar PR gate · behavior gate result (pass / no-regression with defect counts base→head) · Tirion attempts · cost.
4. **Before → after** for each target, from the Sonar measures.
5. **What broke, and what we did about it**: crash/resume timeline from the ledger (kill time, restart, reconcile decisions); gate failures and how they were fixed; permission_fail events ("Tirion asked for something it may not do unattended; we refused, nobody was woken up").
6. **What we refused to touch**: every REFUSED issue with its one-line reason (refuse_paths, needs_human, retries exhausted, out-of-scope diff, behavior regression).
7. **Receipt**: total runtime, Tirion runs, Omega triage calls, tokens and USD split Omega/Tirion, time spent waiting on SonarQube, % of time doing work vs waiting.

The HTML should feel like a well-set printed handover sheet: a strong headline line, a compact table, a quiet timeline. One accent colour, system font stack. Keep it calm and readable, not a dashboard.

## Tests

`test/report.test.ts`: build both outputs from a fixture ledger that contains a merge, a refusal, a gate failure followed by a fix, a permission_fail, and a crash/resume. Snapshot the markdown. Check that the HTML contains no `http(s)://` asset references other than links to GitHub PRs and SonarQube. Check that unknown values print "unknown".

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Generate a sample from the fixture ledger into `docs/sample-morning-report.md` and `.html`, labelled at the top as a sample built from test data. Commit with `feat(report): honest night-shift handover report (P10)`. Do not push.

