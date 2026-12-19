# P05 — Git, worktrees and idempotency keys

Follow `AGENTS.md`. Read `docs/SPEC.md` section 5.

## Build `src/git.ts`

All functions take a repo path and run `git` / `gh` through `node:child_process` `execFile` (no shell strings). Every function must be **idempotent**: calling it twice gives the same state and no error.

- `issueKey(sonarIssueKey, filePath, baseBlobSha)`: sha1 of `sonarIssueKey:filePath:baseBlobSha`, first 10 hex characters.
- `branchFor(key)` → `proofshift/<key>`.
- `blobSha(repo, ref, filePath)`.
- `ensureWorktree(repo, key, baseSha, root)`: creates `<root>/<key>` on `proofshift/<key>` at `baseSha`. If it already exists, it checks HEAD and branch and repairs it if needed. Returns the path.
- `resetWorktree(path, baseSha)`.
- `removeWorktree(repo, path)`.
- `findCommitWithTrailer(path, branch, key)`: finds a commit on the branch (since base) whose message has the trailer `ProofShift-Key: <key>`.
- `commitWithTrailers(path, { key, attempt, issueKey, rule, summary })`: stages all changes and commits with the trailers `ProofShift-Key`, `ProofShift-Attempt`, `Sonar-Issue`, `Sonar-Rule`. Returns the sha. If there is nothing to commit, returns undefined.
- `changedFiles(path, baseSha)`: files changed relative to base, including untracked files.
- `assertDiffScope(changed, allowed)`: returns `{ ok, outside[] }`. `allowed` is a list of exact paths and globs.
- `findRemoteBranch(repo, branch)`, `pushBranch(path, branch)` (force-with-lease only on our own `proofshift/*` branches).
- `findOpenPr(repoSlug, branch)` and `findPrByHead(repoSlug, branch)` via `gh pr list --json number,headRefOid,state,url --head <branch>`.
- `createPr(repoSlug, { branch, base, title, body })`: first checks `findPrByHead`, so it **never creates a duplicate**.
- `mergePr(repoSlug, number, expectedHeadSha)`: uses `gh pr merge --squash --match-head-commit <sha>`. If the PR is already merged, it returns `"already-merged"`.

## Tests (`test/git.test.ts`)

Use a temporary repo created in the test (`git init`, a few commits) and a temporary bare repo as `origin`. Do not touch any real GitHub repo. Cover: stable key; `ensureWorktree` twice gives the same path and branch; trailer commit found after a "crash" (new process state = call again); `changedFiles` includes an untracked file; diff scope reports a file outside the allowed list; `pushBranch` twice is fine. For `gh`, inject a fake runner and test that `createPr` does not create when a PR exists, and that `mergePr` passes `--match-head-commit`.

## Finish

Run exactly `npm test`, `npm run lint`, `npm run typecheck`. Commit with `feat(git): idempotent worktrees, trailers and PR helpers (P05)`. Do not push. Report the results.

