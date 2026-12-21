# P13g: README fixes after the operator's review of P13f

Docs and one comment only. Do not touch `src/`, `test/`, `scripts/`, `proofshift.yml`, `runs/` or `docs/diagrams/`.

## 1. The regex fuzz script left `main`

`docs/evidence/regex-fuzz-2026-12-21.mjs` is gone from `main` (commit `427a409`). The script has to contain the old super-linear regexes in order to compare old and new behavior.

Committed in `ad47106`, it added 28 SonarQube issues to ProofShift:
- 26 `javascript:S8786`;
- a BLOCKER `S2189` and a MAJOR `S5850` in its own comparison helpers.

That turned the `main` quality gate red (`new_reliability_rating` 5). It also failed CI's `npm run lint` on two unused parameters.

The operator removed it, and did not change the gate or the analysis scope.

- In `README.md`, replace every link to the script with this permalink: `https://github.com/duongnq2798/proofshift/blob/ad47106/docs/evidence/regex-fuzz-2026-12-21.mjs`. Label it "the script, at commit `ad47106`". Keep the link to `docs/evidence/regex-fuzz-2026-12-21-result.txt`.
- In "What went wrong, and how we fixed it", add one row after P12v:
  - prompt cell: `evidence` (no link);
  - what went wrong: the paragraph above, in plain words;
  - fix commit: `427a409`.

  Also add one line to the honest notes: the operator's own evidence file, not the crew, is what turned the gate red.
- Check `docs/ARCHITECTURE.md` and `docs/DEVELOPMENT.md` for links to the script, and fix them the same way.

## 2. Regenerating a report needs the machine that ran the crew

The operator ran `npm run report -- --date 2026-12-21` on a fresh clone on 2026-12-21. The headline came out different from the committed one:
- "unknown Sonar issues closed";
- 74 refused instead of 69;
- 15 resolved upstream instead of 3.

The report reads the checkpoints in `.proofshift/checkpoints/`. That folder is git-ignored, so a fresh clone does not have it.

- Add this to "Limits", next to "Old reports cannot be regenerated exactly", in two or three plain sentences. The committed report is the record.
- Add the same point to `docs/DEVELOPMENT.md` where the report command is explained.

## 3. `.env.example` comment

Its comment says "a dry run falls back to a fake Triage". That is false. With `--triage model` (the default), `triageSetup` in `src/crew-wiring.ts` stops with an error when `ANTHROPIC_API_KEY` is missing, dry run or not.

Rewrite the comment to say:
- the key is needed for `--triage model`, the default;
- `--triage rules` needs no key, for a dry run or a real run.

Change only that comment line.

## Check

- `npm run lint`, `npm run typecheck` and `npm test` pass.
- Every relative link in `README.md`, `docs/ARCHITECTURE.md` and `docs/DEVELOPMENT.md` points to a file that exists. `grep -rn "regex-fuzz-2026-12-21.mjs"` in those three files finds only the `ad47106` permalink.

Commit message: `docs(readme): fuzz script permalink and the red-gate note; fresh-clone report limit; .env.example triage comment (P13g)`.
