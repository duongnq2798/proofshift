# ProofShift pull-the-plug test: PASS

- target: timber
- issues to finish: 2
- triage: rules
- kill when an issue enters: LOCAL_VERIFIED (seed 1445024557 (random; pass --seed 1445024557 to repeat))
- issue in flight: 7ab2642941

## Timeline

| event | time | detail |
| --- | --- | --- |
| start | 2026-12-20T16:56:20+07:00 | `npm run crew -- --config proofshift.yml --target timber --max-issues 2 --triage rules --hours 1` |
| kill (SIGKILL to the process group) | 2026-12-20T16:58:11+07:00 | 7ab2642941 was LOCAL_VERIFIED (asked for LOCAL_VERIFIED) |
| restart | 2026-12-20T16:58:13+07:00 | 2s after the kill |
| reconcile | 2026-12-20T16:58:24+07:00 | 04c53b37c5: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 079306f9a3: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 0a95ab5373: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 0b369f571b: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 0dadacf4cc: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 2003e6e76d: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 3298a1fc64: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 36544e532c: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 36a241bc5f: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 39bc651321: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 40d2bd24fb: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 41bfb643c5: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 46fa62741b: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 47973cd2ad: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 493cb3eadb: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 49b0e1a430: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 4db01f7ec8: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 5ab62faf60: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 5dd89d9b3e: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 6484f52be7: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 658d8550d6: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 6b261adbc3: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 72166fe1a1: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 79620298e6: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 7ab2642941: openPr: no remote branch and no PR |
| reconcile | 2026-12-20T16:58:24+07:00 | 82cc622a0d: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 885c601a66: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 8f8a0fd0dc: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 9391c342d5: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | aea1bae6b6: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | b38cc46019: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | b55fad7ee5: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | c8b5115906: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | d44a69bf67: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | d9ad904975: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | daf9632ce5: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | df11e446d9: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | e804f1d9f0: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | eb66fd0ab6: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | fad71e95bd: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | fde99cb714: start: not started yet |
| reconcile | 2026-12-20T16:58:24+07:00 | 0579427f24: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 1b62d55f88: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 1ce61c89ee: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 1d1afdbef0: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 240d609d89: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 305e896ca4: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 3d1bc0eb11: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 44eda8bd41: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 458b60f276: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 5251eeea6b: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 626257bd08: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 67c304cffc: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 68eda475c6: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 7279b0ef2c: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 76415bc4bf: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 7954c9e5d6: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 79a928df5b: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 7af6e86f1a: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 8ecb6a4039: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 922677f47f: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | 9b30ea8954: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | a5f89d2bdc: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | a601915d4f: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | affb345bd4: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | beada629b8: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | c147b56ad5: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | c4b23c8935: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | cfe14c31a7: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | d7803a0645: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | dd9842d99d: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | df7718b9e2: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | e2f0785bcd: skipped (already done, verified on remote) |
| reconcile | 2026-12-20T16:58:24+07:00 | e93fbd2a91: skipped (already done, verified on remote) |
| end | 2026-12-20T17:00:19+07:00 | 3m59s in total |

## What existed

| moment | local branches | remote branches | PRs | ProofShift-Key commits |
| --- | --- | --- | --- | --- |
| at the kill | proofshift/1b62d55f88, proofshift/1ce61c89ee, proofshift/240d609d89, proofshift/44eda8bd41, proofshift/458b60f276, proofshift/67c304cffc, proofshift/68eda475c6, proofshift/7279b0ef2c, proofshift/76415bc4bf, proofshift/7954c9e5d6, proofshift/7ab2642941, proofshift/a601915d4f, proofshift/c4b23c8935, proofshift/e93fbd2a91 | proofshift/1b62d55f88, proofshift/1ce61c89ee, proofshift/240d609d89, proofshift/44eda8bd41, proofshift/458b60f276, proofshift/68eda475c6, proofshift/7279b0ef2c, proofshift/76415bc4bf, proofshift/a601915d4f, proofshift/c4b23c8935, proofshift/e93fbd2a91 | #12 MERGED, #11 MERGED, #10 MERGED, #9 MERGED, #8 MERGED, #7 MERGED, #6 MERGED, #5 MERGED, #4 MERGED, #3 MERGED, #2 MERGED | 7ab2642941, 76415bc4bf, 458b60f276, 7279b0ef2c, 1b62d55f88, 68eda475c6, c4b23c8935, a601915d4f, 1ce61c89ee, e93fbd2a91, 240d609d89, 44eda8bd41 |
| at the end | proofshift/1b62d55f88, proofshift/1ce61c89ee, proofshift/240d609d89, proofshift/44eda8bd41, proofshift/458b60f276, proofshift/67c304cffc, proofshift/68eda475c6, proofshift/7279b0ef2c, proofshift/76415bc4bf, proofshift/7954c9e5d6, proofshift/7ab2642941, proofshift/a601915d4f, proofshift/b38cc46019, proofshift/c4b23c8935, proofshift/e93fbd2a91 | proofshift/1b62d55f88, proofshift/1ce61c89ee, proofshift/240d609d89, proofshift/44eda8bd41, proofshift/458b60f276, proofshift/68eda475c6, proofshift/7279b0ef2c, proofshift/76415bc4bf, proofshift/7ab2642941, proofshift/a601915d4f, proofshift/c4b23c8935, proofshift/e93fbd2a91 | #13 MERGED, #12 MERGED, #11 MERGED, #10 MERGED, #9 MERGED, #8 MERGED, #7 MERGED, #6 MERGED, #5 MERGED, #4 MERGED, #3 MERGED, #2 MERGED | 7ab2642941, 76415bc4bf, 458b60f276, 7279b0ef2c, 1b62d55f88, 68eda475c6, c4b23c8935, a601915d4f, 1ce61c89ee, e93fbd2a91, 240d609d89, 44eda8bd41 |

## Verdict

| check | result | evidence |
| --- | --- | --- |
| No duplicate work | PASS | one branch, at most one PR and one commit per attempt for every ProofShift-Key; at most one live PR per Sonar issue; no repeated Tirion call for a fixed issue |
| Resumed, not restarted | PASS | 7ab2642941: the first event after the restart is a reconcile decision |
| Ledger intact | PASS | 188 events, every line parses |
| Issues finished | PASS | 3 of 2 issues reached MERGED or REFUSED (79a928df5b, 7ab2642941, b38cc46019) |

**PASS**
