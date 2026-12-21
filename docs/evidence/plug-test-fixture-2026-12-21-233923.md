# ProofShift pull-the-plug test: PASS

**Fixture mode uses fakes:** a local throwaway git repo, a fake SonarQube, a fake GitHub (a PR store kept in a file, so it survives the kill) and a fake Tirion script that edits the file after a delay. It shows the crash and resume logic itself, not the integrations.

- target: fixture
- issues to finish: 3
- triage: model
- kill when an issue enters: TIRION_RUNNING (seed 1511537931 (random; pass --seed 1511537931 to repeat))
- issue in flight: 5a53f387ca

## Timeline

| event | time | detail |
| --- | --- | --- |
| start | 2026-12-21T23:39:23+07:00 | `tsx scripts/fixture-crew.ts --config proofshift.yml --target fixture --max-issues 3   (cwd: /tmp/proofshift-plug-POi77f)` |
| kill (SIGKILL to the process group) | 2026-12-21T23:39:31+07:00 | 5a53f387ca was TIRION_RUNNING (asked for TIRION_RUNNING) |
| restart | 2026-12-21T23:39:31+07:00 | 0s after the kill |
| reconcile | 2026-12-21T23:39:39+07:00 | 5a53f387ca: resumeTirion: no trailer commit, clean worktree: resume Tirion |
| reconcile | 2026-12-21T23:39:39+07:00 | 8e01bd39c1: start: not started yet |
| reconcile | 2026-12-21T23:39:39+07:00 | f9ead79fff: start: not started yet |
| end | 2026-12-21T23:40:18+07:00 | 55s in total |

## What existed

| moment | local branches | remote branches | PRs | ProofShift-Key commits |
| --- | --- | --- | --- | --- |
| at the kill | proofshift/5a53f387ca | none | none | none |
| at the end | proofshift/5a53f387ca, proofshift/8e01bd39c1, proofshift/f9ead79fff | proofshift/5a53f387ca, proofshift/8e01bd39c1, proofshift/f9ead79fff | #1 MERGED, #2 MERGED, #3 MERGED | f9ead79fff, 8e01bd39c1, 5a53f387ca |

## Verdict

| check | result | evidence |
| --- | --- | --- |
| No duplicate work | PASS | one branch, at most one PR and one commit per attempt for every ProofShift-Key; at most one live PR per Sonar issue; no repeated Tirion call for a fixed issue |
| Resumed, not restarted | PASS | 5a53f387ca: the first event after the restart is a reconcile decision |
| Ledger intact | PASS | 68 events, every line parses |
| Issues finished | PASS | 3 of 3 issues reached MERGED or REFUSED (5a53f387ca, 8e01bd39c1, f9ead79fff) |

**PASS**
