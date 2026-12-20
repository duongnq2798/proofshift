import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { noteCommand, parseNoteArgs, writeNote, type NoteDeps } from "../src/note.js";
import { Ledger, type LedgerEvent } from "../src/store.js";

describe("parseNoteArgs", () => {
  it("takes the moment the note is about and its text", () => {
    expect(parseNoteArgs(["--about", "2026-12-20T12:03:00+07:00", "stopped by hand"])).toEqual({
      about: "2026-12-20T05:03:00.000Z",
      text: "stopped by hand",
    });
  });

  it("refuses a missing or unreadable time, and an empty text", () => {
    expect(() => parseNoteArgs(["text"])).toThrow(/--about/);
    expect(() => parseNoteArgs(["--about", "yesterday", "text"])).toThrow(/ISO time/);
    expect(() => parseNoteArgs(["--about", "2026-12-20T05:03:00Z"])).toThrow(/its text/);
    expect(() => parseNoteArgs(["--about", "2026-12-20T05:03:00Z", "  "])).toThrow(/its text/);
  });
});

describe("writeNote", () => {
  it("appends an operator_note stamped with the real current time, to the ledger of the night it is about", async () => {
    const written: { date: string; event: LedgerEvent }[] = [];
    const deps: NoteDeps = {
      ledgerFor: (date) => ({ append: (event) => Promise.resolve(void written.push({ date, event })) }),
      now: () => new Date("2026-12-21T02:00:00.000Z"),
    };
    await writeNote(deps, { about: "2026-12-20T05:12:10.000Z", text: "why the run was stopped" });
    expect(written).toEqual([
      {
        date: "2026-12-20",
        event: {
          ts: "2026-12-21T02:00:00.000Z",
          agent: "operator",
          kind: "operator_note",
          about: "2026-12-20T05:12:10.000Z",
          detail: "why the run was stopped",
        },
      },
    ]);
  });
});

describe("the command", () => {
  let dir: string | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("appends to the ledger file without touching the lines already there", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "proofshift-note-"));
    const earlier: LedgerEvent = { ts: "2026-12-20T04:00:00.000Z", agent: "crew", kind: "sweep", detail: "" };
    await new Ledger(dir, "2026-12-20").append(earlier);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const deps: NoteDeps = { ledgerFor: (date) => new Ledger(dir as string, date), now: () => new Date("2026-12-21T02:00:00.000Z") };
    await noteCommand(["--about", "2026-12-20T05:12:10Z", "stopped by hand"], deps);
    const lines = (await readFile(new Ledger(dir, "2026-12-20").file, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] as string)).toEqual(earlier);
    expect(JSON.parse(lines[1] as string)).toMatchObject({ kind: "operator_note", ts: "2026-12-21T02:00:00.000Z", detail: "stopped by hand" });
  });
});
