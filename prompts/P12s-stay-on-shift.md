# P12s — stay on shift until the deadline (`--stay`)

## Why

`Crew.loop()` in `src/crew.ts` returns `"backlog-empty"` as soon as the planner has nothing to run. A real night shift does not clock out at 02:00 because the queue is empty for a moment. Merges change the code, new commits arrive, and the next scout (every `SCOUT_INTERVAL_MS`, 30 minutes) can find new issues. Tonight's run covers three targets and is meant to last the whole night (`--hours 6.5`). If the backlog drains after about 3 hours, the crew stops early, and the next scouts never happen.

## What to build

1. **A `--stay` flag** for the crew command in `src/cli.ts`, shown in the usage line. It goes into `CrewOptions` as `stay?: boolean`, and the default is `false`. Without the flag, behaviour is exactly as it is now, and the existing tests stay as they are.

2. **The loop with `stay`.** When `stay` is true and `pickNext()` returns nothing:
   - Do not return `"backlog-empty"`.
   - Append one ledger event `{agent: "crew", kind: "idle", detail: "backlog empty; next scout at <ISO time>"}`.
   - Wait until the next scout is due (`lastScout + interval`), but never past the deadline (`started + hours`).
   - The wait must be interruptible. Check `deps.shouldStop()` at least every few seconds, so SIGINT/SIGTERM still shuts down cleanly with `stopReason "signal"`. Inject the sleep through `CrewDeps`, for example `sleep(ms): Promise<void>`, with a real default in the wiring, so tests run instantly with a fake clock.
   - After the wait, append `{agent: "crew", kind: "idle_end", detail: "idle <duration>"}`, then go round the loop again. `pickNext()` rescouts because the scout is now due, then triages and plans.
   - The usual stop reasons still win: signal, infrastructure, deadline, max-issues and budget. When the deadline comes during an idle wait, the crew ends with `"deadline"`.
   - Do not busy-loop. If a rescout still finds nothing, idle again until the next scout.

3. **The report must not count idle time as work.** Check how `src/report*.ts` computes "work" today, for example "1h33m of work". If idle spans could inflate it, subtract them.
   - Add the shift's wall-clock span to the receipt or headline so a reader sees both numbers. For example: `shift 6h31m, of which 3h12m working (49%), 3h19m idle`. Use the real ledger events (`idle`/`idle_end`, run start/finished); never estimate.
   - A run that crashed in the middle of an idle wait has an `idle` with no `idle_end`. End that span at the run's last event.

## Tests

Use a fake clock and fake sleep, with no real waiting:
- With `stay`, an empty backlog idles until the next scout, rescouts, runs a newly found issue, and finally stops at `"deadline"`.
- With `stay`, a signal during an idle wait stops with `"signal"` and logs `shutdown`.
- Without `stay`, an empty backlog still returns `"backlog-empty"`. This is the existing behaviour.
- In the report, idle spans are excluded from work time, and the shift span is shown.

## Rules

- Do not change `proofshift.yml`, the quality gate or any target repo.
- Keep the whole suite green, and run `npm run lint`, `npm run typecheck` and `npm test`.
- Document `--stay` in one or two sentences in the README's run section: why it exists, and that the report separates idle time from work time.
- Commit message: `feat(crew): --stay keeps the shift open until the deadline (idle is logged, not counted as work)`.
