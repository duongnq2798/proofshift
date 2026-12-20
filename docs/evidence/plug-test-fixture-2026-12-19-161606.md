# ProofShift pull-the-plug test: PASS

**Fixture mode uses fakes:** a local throwaway git repo, a fake SonarQube, a fake GitHub (a PR store kept in a file, so it survives the kill) and a fake Tirion script that edits the file after a delay. It shows the crash and resume logic itself, not the integrations.

- target: fixture (fixture)
- issues to finish: 2
- kill when an issue enters: TIRION_RUNNING (seed 1411139336 (random; pass --seed 1411139336 to repeat))
- issue in flight: 5a53f387ca

## Timeline

| event | time | detail |
| --- | --- | --- |
| start | 2026-12-19T16:16:06+07:00 | `tsx scripts/fixture-crew.ts --config proofshift.yml --target fixture --max-issues 2   (cwd: /tmp/tirion-1000-sessions/5f6daa50/sess_c050e06d1cd524ed/proofshift-plug-rBq4ax)` |
| kill (SIGKILL to the process group) | 2026-12-19T16:16:12+07:00 | 5a53f387ca was TIRION_RUNNING (asked for TIRION_RUNNING) |
| restart | 2026-12-19T16:16:12+07:00 | 0s after the kill |
| reconcile | 2026-12-19T09:16:15.086Z | 5a53f387ca: resumeTirion: no trailer commit, clean worktree: resume Tirion |
| reconcile | 2026-12-19T09:16:15.091Z | 8e01bd39c1: start: not started yet |
| end | 2026-12-19T16:16:30+07:00 | 24s in total |

## What existed

| moment | local branches | remote branches | PRs | ProofShift-Key commits |
| --- | --- | --- | --- | --- |
| at the kill | proofshift/5a53f387ca | none | none | none |
| at the end | proofshift/5a53f387ca, proofshift/8e01bd39c1 | proofshift/5a53f387ca, proofshift/8e01bd39c1 | #1 MERGED, #2 MERGED | 8e01bd39c1, 5a53f387ca |

## Verdict

| check | result | evidence |
| --- | --- | --- |
| No duplicate work | PASS | one branch, at most one PR and one commit per attempt for every ProofShift-Key; no repeated Tirion call for a fixed issue |
| Resumed, not restarted | PASS | 5a53f387ca: the first event after the restart is a reconcile decision |
| Ledger intact | PASS | 41 events, every line parses |
| Issues finished | PASS | 2 of 2 issues reached MERGED or REFUSED (5a53f387ca, 8e01bd39c1) |

**PASS**
