import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IssueRecord, IssueState } from "../src/state.js";
import { CheckpointStore, Ledger, type LedgerEvent } from "../src/store.js";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "ps-store-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function record(key: string, state: IssueState = "QUEUED"): IssueRecord {
  return {
    key,
    target: "timber",
    sonarIssueKey: "AX1",
    rule: "typescript:S2871",
    severity: "MAJOR",
    filePath: "src/a.ts",
    line: 3,
    baseSha: "deadbeef",
    state,
    attempt: 0,
    tirionSessionId: `ps-${key}`,
    branch: `proofshift/${key}`,
    prNumber: 7,
    history: [{ at: "2026-12-20T22:30:00.000Z", from: "QUEUED", to: state, note: "n" }],
  };
}

describe("CheckpointStore", () => {
  it("round-trips a record and leaves no tmp file behind", async () => {
    const dir = path.join(tmp, "checkpoints");
    const store = new CheckpointStore(dir);
    const saved = record("aaaaaaaaaa", "PR_OPEN");
    await store.save(saved);
    expect(await store.load("aaaaaaaaaa")).toEqual(saved);
    expect(existsSync(path.join(dir, "aaaaaaaaaa.json.tmp"))).toBe(false);
  });

  it("overwrites an existing checkpoint", async () => {
    const store = new CheckpointStore(tmp);
    await store.save(record("aaaaaaaaaa"));
    await store.save(record("aaaaaaaaaa", "WORKTREE_READY"));
    expect((await store.load("aaaaaaaaaa"))?.state).toBe("WORKTREE_READY");
  });

  it("returns undefined for a missing key and [] for a missing directory", async () => {
    const store = new CheckpointStore(path.join(tmp, "nope"));
    expect(await store.load("aaaaaaaaaa")).toBeUndefined();
    expect(await store.list()).toEqual([]);
  });

  it("rejects keys that could escape the directory", async () => {
    const store = new CheckpointStore(tmp);
    await expect(store.load("../evil")).rejects.toThrow(/invalid issue key/);
    await expect(store.save(record("a/b"))).rejects.toThrow(/invalid issue key/);
  });

  it("ignores a leftover .tmp file from a simulated crash", async () => {
    const store = new CheckpointStore(tmp);
    await store.save(record("aaaaaaaaaa"));
    writeFileSync(path.join(tmp, "bbbbbbbbbb.json.tmp"), '{"key": "bbbbbbbbbb", "sta');
    writeFileSync(path.join(tmp, "aaaaaaaaaa.json.tmp"), "garbage");
    expect((await store.list()).map((r) => r.key)).toEqual(["aaaaaaaaaa"]);
    expect((await store.load("aaaaaaaaaa"))?.key).toBe("aaaaaaaaaa");
  });

  it("listUnfinished excludes MERGED and REFUSED", async () => {
    const store = new CheckpointStore(tmp);
    await store.save(record("aaaaaaaaaa", "TIRION_RUNNING"));
    await store.save(record("bbbbbbbbbb", "MERGED"));
    await store.save(record("cccccccccc", "REFUSED"));
    await store.save(record("dddddddddd", "SONAR_PENDING"));
    expect((await store.list()).map((r) => r.key)).toEqual([
      "aaaaaaaaaa",
      "bbbbbbbbbb",
      "cccccccccc",
      "dddddddddd",
    ]);
    expect((await store.listUnfinished()).map((r) => r.key)).toEqual(["aaaaaaaaaa", "dddddddddd"]);
  });

  it("rejects a checkpoint with an unknown state", async () => {
    writeFileSync(path.join(tmp, "aaaaaaaaaa.json"), JSON.stringify({ ...record("aaaaaaaaaa"), state: "BOGUS" }));
    await expect(new CheckpointStore(tmp).load("aaaaaaaaaa")).rejects.toThrow();
  });
});

describe("Ledger", () => {
  const event = (kind: string): LedgerEvent => ({
    ts: "2026-12-20T22:30:00.000Z",
    agent: "worker",
    key: "aaaaaaaaaa",
    from: "QUEUED",
    to: "WORKTREE_READY",
    kind,
    detail: "d",
  });

  it("writes to runs/<date>/ledger.jsonl and reads events back", async () => {
    const ledger = new Ledger(tmp, "2026-12-20");
    expect(await ledger.read()).toEqual([]);
    await ledger.append(event("one"));
    await ledger.append({ ts: "t", agent: "scout", kind: "two", detail: "" });
    const file = path.join(tmp, "runs", "2026-12-20", "ledger.jsonl");
    expect(readFileSync(file, "utf8").split("\n")).toHaveLength(3);
    expect((await ledger.read()).map((e) => e.kind)).toEqual(["one", "two"]);
  });

  it("is append-only across instances", async () => {
    await new Ledger(tmp, "d").append(event("one"));
    await new Ledger(tmp, "d").append(event("two"));
    expect((await new Ledger(tmp, "d").read()).map((e) => e.kind)).toEqual(["one", "two"]);
  });

  it("skips a torn final line and later appends still parse", async () => {
    const ledger = new Ledger(tmp, "d");
    await ledger.append(event("one"));
    appendFileSync(ledger.file, '{"ts":"2026-12-20T22:3');
    expect((await ledger.read()).map((e) => e.kind)).toEqual(["one"]);
    await ledger.append(event("two"));
    await ledger.append(event("three"));
    expect((await ledger.read()).map((e) => e.kind)).toEqual(["one", "two", "three"]);
  });
});
