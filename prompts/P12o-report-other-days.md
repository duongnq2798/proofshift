# P12o — "Merged on earlier days" also counts later days

Follow `AGENTS.md`. Do not edit `runs/` or `proofshift.yml`.

## What is wrong

After P12n, `npm run report -- --date 2026-12-20` prints `4 PRs merged on earlier days are in those days' reports.` Those 4 are Timber #14–#17, which were merged on 2026-12-21: a later day, not an earlier one. The line counts every merge outside the report's date and calls all of them earlier.

## Fix

Count the merges before and after the report's date separately, using the same date rule P12n uses. Print only the parts that are not zero:
- `N PRs merged on earlier days are in those days' reports.`
- `N PRs merged on later days are in those days' reports.`
- `N PRs merged on earlier days and M on later days are in those days' reports.`

Use the singular when N or M is 1.

Tests:
- a day with only later merges;
- a day with only earlier merges;
- a day with both;
- a day with neither, which prints no line.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit only code and tests, with `fix(report): count merges on earlier and later days separately (P12o)`. Do not push.
