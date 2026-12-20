import type { ReportInput, ReportTarget } from "../../src/report-types.js";
import type { IssueRecord, IssueState } from "../../src/state.js";
import type { LedgerEvent } from "../../src/store.js";
import { firstMergeClosesFacts } from "./report-facts.js";

/** A made-up night for the morning report: one target, eight issues, one crash. Nothing here came from a real run. */
export const FIXTURE_TARGETS: ReportTarget[] = [{ name: "timber", repo: "owner/timber", sonarProject: "owner_timber" }];

export const FIXTURE_DATE = "2026-12-22";

const BASE = "b".repeat(40);
const START = "typescript:S";

function ts(when: string): string {
  return `2026-12-${when.slice(0, 2)}T${when.slice(3)}.000Z`;
}

function ev(when: string, agent: string, kind: string, detail: string, key?: string): LedgerEvent {
  const mode = kind === "triage" ? { mode: "model" as const } : {};
  return { ts: ts(when), agent, kind, detail, ...mode, ...(key === undefined ? {} : { key }) };
}

function tr(when: string, key: string, from: IssueState, to: IssueState, detail: string): LedgerEvent {
  const agent = to === "WORKTREE_READY" || to === "TIRION_RUNNING" ? "fixer" : "verifier";
  return { ts: ts(when), agent, key, kind: "transition", from, to, detail };
}

interface Meta {
  rule: string;
  file: string;
  prNumber?: number;
}

const ISSUES: Record<string, Meta> = {
  a1a1a1a1a1: { rule: "2871", file: "src/sort.ts", prNumber: 11 },
  b2b2b2b2b2: { rule: "3776", file: "src/parse.ts", prNumber: 12 },
  c3c3c3c3c3: { rule: "1854", file: ".github/workflows/ci.yml" },
  d4d4d4d4d4: { rule: "1192", file: "src/render.ts", prNumber: 13 },
  e5e5e5e5e5: { rule: "4144", file: "src/auth.ts" },
  f6f6f6f6f6: { rule: "6544", file: "src/api.ts" },
  "88b8b8b8b8": { rule: "3358", file: "src/mesh.ts" },
  a7a7a7a7a7: { rule: "2871", file: "src/util.ts", prNumber: 14 },
};

const MEASURES =
  "ncloc=4200 bugs=3 vulnerabilities=1 code_smells=118 cognitive_complexity=912 sqale_rating=2.0 reliability_rating=2.0 security_rating=1.0";

const TRIAGE_FIXER = (key: string, when: string): LedgerEvent =>
  ev(when, "triage", "triage", "route=fixer usdMicros=2000 tokens=1800 reason=mechanical change", key);

/** Ledger events in time order. */
function buildEvents(): LedgerEvent[] {
  const keys = Object.keys(ISSUES);
  const queued = keys.map((key, index) => ev(`22 22:00:${String(10 + index).padStart(2, "0")}`, "scout", "queued", `message of ${key}`, key));
  return [
    ev("22 22:00:00", "crew", "sweep", "0 stale Tirion session(s) swept"),
    ev("22 22:00:05", "crew", "measures_start", `target=timber ${MEASURES}`),
    ev("22 22:00:09", "scout", "scan", "timber: 8 issues, 8 queued, 0 refused (refuse_paths), 0 known, 0 without a file at base"),
    ...queued,
    tr("22 22:00:30", "c3c3c3c3c3", "QUEUED", "REFUSED", "refuse_paths"),
    ...["a1a1a1a1a1", "b2b2b2b2b2", "d4d4d4d4d4", "e5e5e5e5e5", "88b8b8b8b8", "a7a7a7a7a7"].map((key, index) =>
      TRIAGE_FIXER(key, `22 22:01:${String(index).padStart(2, "0")}`),
    ),
    ev("22 22:01:10", "triage", "triage", "route=needs_human usdMicros=2500 tokens=2100 reason=changes the public API", "f6f6f6f6f6"),
    tr("22 22:01:10", "f6f6f6f6f6", "QUEUED", "REFUSED", "needs_human: changes the public API"),

    // A1: a plain merge.
    tr("22 22:10:00", "a1a1a1a1a1", "QUEUED", "WORKTREE_READY", "worktree ready"),
    tr("22 22:10:30", "a1a1a1a1a1", "WORKTREE_READY", "TIRION_RUNNING", "attempt 1"),
    ev("22 22:18:00", "fixer", "tirion", "class=ok exit=0 usdMicros=90000", "a1a1a1a1a1"),
    ev("22 22:19:00", "verifier", "verify", "pass: 3/3 commands ok, 0 skipped defects=8->8", "a1a1a1a1a1"),
    tr("22 22:19:01", "a1a1a1a1a1", "TIRION_RUNNING", "LOCAL_VERIFIED", "behavior gate passed"),
    tr("22 22:20:00", "a1a1a1a1a1", "LOCAL_VERIFIED", "PR_OPEN", "PR #11 open for 1111aaaa"),
    tr("22 22:20:01", "a1a1a1a1a1", "PR_OPEN", "SONAR_PENDING", "waiting for the quality gate"),
    ev("22 22:26:00", "verifier", "gate", "pr=11 status=OK failed=none", "a1a1a1a1a1"),
    ev("22 22:26:01", "verifier", "complexity", "pr=11 file=src/sort.ts base=40 head=31", "a1a1a1a1a1"),
    tr("22 22:26:02", "a1a1a1a1a1", "SONAR_PENDING", "GATE_PASSED", "gate OK for 1111aaaa"),
    tr("22 22:26:20", "a1a1a1a1a1", "GATE_PASSED", "MERGED", "PR #11 merged"),

    // B2: the gate fails once, Tirion fixes it, it merges.
    tr("22 22:50:00", "b2b2b2b2b2", "QUEUED", "WORKTREE_READY", "worktree ready"),
    tr("22 22:50:30", "b2b2b2b2b2", "WORKTREE_READY", "TIRION_RUNNING", "attempt 1"),
    ev("22 22:58:00", "fixer", "tirion", "class=ok exit=0 usdMicros=120000", "b2b2b2b2b2"),
    ev("22 22:59:00", "verifier", "verify", "pass: 3/3 commands ok, 0 skipped defects=8->8", "b2b2b2b2b2"),
    tr("22 22:59:01", "b2b2b2b2b2", "TIRION_RUNNING", "LOCAL_VERIFIED", "behavior gate passed"),
    tr("22 23:00:00", "b2b2b2b2b2", "LOCAL_VERIFIED", "PR_OPEN", "PR #12 open for 2222bbbb"),
    tr("22 23:00:01", "b2b2b2b2b2", "PR_OPEN", "SONAR_PENDING", "waiting for the quality gate"),
    ev("22 23:07:00", "verifier", "gate", "pr=12 status=ERROR failed=new_violations", "b2b2b2b2b2"),
    ev("22 23:07:01", "verifier", "complexity", "pr=12 file=src/parse.ts base=22 head=25", "b2b2b2b2b2"),
    tr("22 23:07:02", "b2b2b2b2b2", "SONAR_PENDING", "GATE_FAILED", "quality gate failed on PR #12"),
    tr("22 23:07:10", "b2b2b2b2b2", "GATE_FAILED", "TIRION_RUNNING", "retry, attempt 2"),
    ev("22 23:12:00", "fixer", "tirion", "class=ok exit=0 usdMicros=80000", "b2b2b2b2b2"),
    ev("22 23:13:00", "verifier", "verify", "pass: 3/3 commands ok, 0 skipped defects=8->8", "b2b2b2b2b2"),
    tr("22 23:13:01", "b2b2b2b2b2", "TIRION_RUNNING", "LOCAL_VERIFIED", "behavior gate passed"),
    tr("22 23:14:00", "b2b2b2b2b2", "LOCAL_VERIFIED", "PR_OPEN", "PR #12 open for 3333bbbb"),
    tr("22 23:14:01", "b2b2b2b2b2", "PR_OPEN", "SONAR_PENDING", "waiting for the quality gate"),
    ev("22 23:19:00", "verifier", "gate", "pr=12 status=OK failed=none", "b2b2b2b2b2"),
    ev("22 23:19:01", "verifier", "complexity", "pr=12 file=src/parse.ts base=22 head=17", "b2b2b2b2b2"),
    tr("22 23:19:02", "b2b2b2b2b2", "SONAR_PENDING", "GATE_PASSED", "gate OK for 3333bbbb"),
    tr("22 23:19:20", "b2b2b2b2b2", "GATE_PASSED", "MERGED", "PR #12 merged"),

    // E5: Tirion asks for something it may not do unattended, twice.
    tr("22 23:30:00", "e5e5e5e5e5", "QUEUED", "WORKTREE_READY", "worktree ready"),
    tr("22 23:30:30", "e5e5e5e5e5", "WORKTREE_READY", "TIRION_RUNNING", "attempt 1"),
    ev("22 23:34:00", "fixer", "tirion", "class=permission_fail exit=4 usdMicros=30000", "e5e5e5e5e5"),
    tr("22 23:34:01", "e5e5e5e5e5", "TIRION_RUNNING", "LOCAL_VERIFY_FAILED", "Tirion ended with permission_fail (exit 4) and left no change."),
    tr("22 23:34:02", "e5e5e5e5e5", "LOCAL_VERIFY_FAILED", "TIRION_RUNNING", "retry, attempt 2"),
    ev("22 23:38:00", "fixer", "tirion", "class=permission_fail exit=4 usdMicros=30000", "e5e5e5e5e5"),
    tr("22 23:38:01", "e5e5e5e5e5", "TIRION_RUNNING", "LOCAL_VERIFY_FAILED", "Tirion ended with permission_fail (exit 4) and left no change."),
    tr("22 23:38:02", "e5e5e5e5e5", "LOCAL_VERIFY_FAILED", "REFUSED", "retries exhausted"),

    // 88: the behavior gate sees a regression twice.
    tr("23 00:30:00", "88b8b8b8b8", "QUEUED", "WORKTREE_READY", "worktree ready"),
    tr("23 00:30:30", "88b8b8b8b8", "WORKTREE_READY", "TIRION_RUNNING", "attempt 1"),
    ev("23 00:36:00", "fixer", "tirion", "class=ok exit=0 usdMicros=70000", "88b8b8b8b8"),
    ev("23 00:38:00", "verifier", "verify", "fail: 2/3 commands ok, 0 skipped defects=8->11", "88b8b8b8b8"),
    tr("23 00:38:01", "88b8b8b8b8", "TIRION_RUNNING", "LOCAL_VERIFY_FAILED", "behavior gate failed: make monument/silhouette-gate MONUMENT=khue-van-cac"),
    tr("23 00:38:02", "88b8b8b8b8", "LOCAL_VERIFY_FAILED", "TIRION_RUNNING", "retry, attempt 2"),
    ev("23 00:43:00", "fixer", "tirion", "class=ok exit=0 usdMicros=70000", "88b8b8b8b8"),
    ev("23 00:45:00", "verifier", "verify", "fail: 2/3 commands ok, 0 skipped defects=8->10", "88b8b8b8b8"),
    tr("23 00:45:01", "88b8b8b8b8", "TIRION_RUNNING", "LOCAL_VERIFY_FAILED", "behavior gate failed: make monument/silhouette-gate MONUMENT=khue-van-cac"),
    tr("23 00:45:02", "88b8b8b8b8", "LOCAL_VERIFY_FAILED", "REFUSED", "retries exhausted"),

    // D4: the plug is pulled while Tirion works; the restart picks it up.
    tr("23 02:50:00", "d4d4d4d4d4", "QUEUED", "WORKTREE_READY", "worktree ready"),
    tr("23 02:50:30", "d4d4d4d4d4", "WORKTREE_READY", "TIRION_RUNNING", "attempt 1"),
    ev("23 03:12:00", "fixer", "step", "prepare finished in TIRION_RUNNING", "d4d4d4d4d4"),
    ev("23 03:14:30", "crew", "sweep", "1 stale Tirion session(s) swept"),
    ...["a1a1a1a1a1", "b2b2b2b2b2", "c3c3c3c3c3", "e5e5e5e5e5", "f6f6f6f6f6", "88b8b8b8b8"].map((key, index) =>
      ev(`23 03:14:${String(31 + index).padStart(2, "0")}`, "reconcile", "reconcile", "skipped (already done, verified on remote)", key),
    ),
    ev("23 03:14:40", "reconcile", "reconcile", "resume: no commit with the key trailer yet; tirion --resume ps-d4d4d4d4d4", "d4d4d4d4d4"),
    ev("23 03:14:45", "crew", "measures_start", `target=timber ${MEASURES.replace("code_smells=118", "code_smells=112")}`),
    ev("23 03:22:00", "fixer", "tirion", "class=ok exit=0 usdMicros=110000", "d4d4d4d4d4"),
    ev("23 03:23:00", "verifier", "verify", "pass: 3/3 commands ok, 0 skipped defects=8->8", "d4d4d4d4d4"),
    tr("23 03:23:01", "d4d4d4d4d4", "TIRION_RUNNING", "LOCAL_VERIFIED", "behavior gate passed"),
    tr("23 03:24:00", "d4d4d4d4d4", "LOCAL_VERIFIED", "PR_OPEN", "PR #13 open for 4444dddd"),
    tr("23 03:24:01", "d4d4d4d4d4", "PR_OPEN", "SONAR_PENDING", "waiting for the quality gate"),
    ev("23 03:31:00", "verifier", "gate", "pr=13 status=OK failed=none", "d4d4d4d4d4"),
    tr("23 03:31:01", "d4d4d4d4d4", "SONAR_PENDING", "GATE_PASSED", "gate OK for 4444dddd"),
    tr("23 03:31:20", "d4d4d4d4d4", "GATE_PASSED", "MERGED", "PR #13 merged"),

    // A7: the shift ends while its PR waits for SonarQube.
    tr("23 04:00:00", "a7a7a7a7a7", "QUEUED", "WORKTREE_READY", "worktree ready"),
    tr("23 04:00:30", "a7a7a7a7a7", "WORKTREE_READY", "TIRION_RUNNING", "attempt 1"),
    ev("23 04:07:00", "fixer", "tirion", "class=ok exit=0 usdMicros=95000", "a7a7a7a7a7"),
    ev("23 04:08:00", "verifier", "verify", "pass: 3/3 commands ok, 0 skipped defects=8->8", "a7a7a7a7a7"),
    tr("23 04:08:01", "a7a7a7a7a7", "TIRION_RUNNING", "LOCAL_VERIFIED", "behavior gate passed"),
    tr("23 04:09:00", "a7a7a7a7a7", "LOCAL_VERIFIED", "PR_OPEN", "PR #14 open for 7777aaaa"),
    tr("23 04:09:01", "a7a7a7a7a7", "PR_OPEN", "SONAR_PENDING", "waiting for the quality gate"),
    ev("23 05:00:00", "crew", "error", "workflow cancelled in SONAR_PENDING; the next run resumes it", "a7a7a7a7a7"),
    ev("23 05:00:20", "crew", "measures_end", `target=timber ${MEASURES.replace("code_smells=118", "code_smells=109").replace("cognitive_complexity=912", "cognitive_complexity=884").replace(" security_rating=1.0", "")}`),
    ev("23 05:00:30", "crew", "finished", "deadline after 7h00m, 6 issue(s) run"),
  ].sort((a, b) => a.ts.localeCompare(b.ts));
}

function recordFor(key: string, meta: Meta, events: readonly LedgerEvent[]): IssueRecord {
  const moves = events.filter((event) => event.key === key && event.kind === "transition");
  const last = moves.at(-1);
  const state = (last?.to ?? "QUEUED") as IssueState;
  return {
    key,
    target: "timber",
    sonarIssueKey: `AX-${key}`,
    rule: `${START}${meta.rule}`,
    severity: "MAJOR",
    filePath: meta.file,
    line: 10,
    baseSha: BASE,
    state,
    attempt: moves.filter((move) => move.to === "LOCAL_VERIFY_FAILED" || move.to === "GATE_FAILED").length,
    tirionSessionId: `ps-${key}`,
    branch: `proofshift/${key}`,
    ...(state !== "QUEUED" && meta.prNumber !== undefined ? { prNumber: meta.prNumber } : {}),
    ...(state === "REFUSED" ? { refusedReason: last?.detail ?? "" } : {}),
    history: moves.map((move) => ({
      at: move.ts,
      from: move.from as IssueState,
      to: move.to as IssueState,
      note: move.detail,
    })),
  };
}

/** The ledger, the checkpoints and the targets of the made-up night. */
export function reportFixture(): ReportInput {
  const events = buildEvents();
  const input: ReportInput = {
    date: FIXTURE_DATE,
    events,
    records: Object.entries(ISSUES).map(([key, meta]) => recordFor(key, meta, events)),
    targets: FIXTURE_TARGETS,
    offsetMinutes: 0,
  };
  return { ...input, facts: firstMergeClosesFacts(input) };
}
