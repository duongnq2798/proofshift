import path from "node:path";
import { parseArgs } from "node:util";
import { formatLocalIso, localDate } from "./crew-log.js";
import { Ledger, type LedgerEvent } from "./store.js";

export const NOTE_USAGE = 'usage: crew note --about <ISO time> "<text>"';

export interface NoteArgs {
  /** The moment the note is about, as an ISO time stamp in UTC. */
  about: string;
  text: string;
}

/** `--about <ISO time>` and the text of the note as the one positional argument. */
export function parseNoteArgs(argv: readonly string[]): NoteArgs {
  const { values, positionals } = parseArgs({ args: [...argv], options: { about: { type: "string" } }, allowPositionals: true });
  const text = positionals.join(" ").trim();
  if (values.about === undefined) throw new Error(`note needs --about <ISO time>, the moment it is about\n${NOTE_USAGE}`);
  const about = new Date(values.about);
  if (Number.isNaN(about.getTime())) throw new Error(`--about must be an ISO time such as 2026-12-20T12:03:00+07:00, got "${values.about}"`);
  if (text === "") throw new Error(`note needs its text, so the ledger says what happened\n${NOTE_USAGE}`);
  return { about: about.toISOString(), text };
}

export interface NoteDeps {
  /** The ledger of the night the note is about. */
  ledgerFor(date: string): Pick<Ledger, "append">;
  now(): Date;
}

/**
 * Appends `{ kind: "operator_note", about, detail }`, stamped with the real current time. The ledger stays
 * append-only: a note explains an earlier moment (why a run was stopped) without rewriting it.
 */
export async function writeNote(deps: NoteDeps, args: NoteArgs): Promise<LedgerEvent> {
  const event: LedgerEvent = {
    ts: deps.now().toISOString(),
    agent: "operator",
    kind: "operator_note",
    about: args.about,
    detail: args.text,
  };
  await deps.ledgerFor(localDate(new Date(args.about))).append(event);
  return event;
}

/** `crew note --about <ISO time> "<text>"`: the note goes to the ledger of the night it is about. */
export async function noteCommand(argv: readonly string[], deps?: NoteDeps): Promise<void> {
  const args = parseNoteArgs(argv);
  const real: NoteDeps = deps ?? { ledgerFor: (date) => new Ledger(path.resolve(process.cwd()), date), now: () => new Date() };
  const event = await writeNote(real, args);
  console.log(`noted at ${formatLocalIso(new Date(event.ts))}, about ${formatLocalIso(new Date(args.about))}`);
}
