import { mkdir, open, readFile, readdir, rename } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ISSUE_STATES, isTerminal, type IssueRecord } from "./state.js";

const KEY_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Orders strings by UTF-16 code units, matching the default sort order. */
function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

const StateSchema = z.enum(ISSUE_STATES);

const RecordSchema = z.object({
  key: z.string(),
  target: z.string(),
  sonarIssueKey: z.string(),
  rule: z.string(),
  severity: z.string(),
  filePath: z.string(),
  line: z.number(),
  baseSha: z.string(),
  state: StateSchema,
  attempt: z.number().int().min(0),
  tirionSessionId: z.string(),
  branch: z.string(),
  prNumber: z.number().optional(),
  headSha: z.string().optional(),
  refusedReason: z.string().optional(),
  history: z.array(
    z.object({ at: z.string(), from: StateSchema, to: StateSchema, note: z.string() }),
  ),
});

function assertKey(key: string): void {
  if (!KEY_PATTERN.test(key)) throw new Error(`invalid issue key "${key}"`);
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

/** Writes `data` and fsyncs it before closing. */
async function writeSynced(file: string, data: string, flag: "w" | "a"): Promise<void> {
  const handle = await open(file, flag);
  try {
    await handle.writeFile(data, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDir(dir: string): Promise<void> {
  try {
    const handle = await open(dir, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Directory fsync is best effort (unsupported on some platforms).
  }
}

export class CheckpointStore {
  constructor(private readonly dir: string) {}

  private fileFor(key: string): string {
    assertKey(key);
    return path.join(this.dir, `${key}.json`);
  }

  /** Atomic: write `<key>.json.tmp`, fsync, rename over `<key>.json`. */
  async save(record: IssueRecord): Promise<void> {
    const file = this.fileFor(record.key);
    const tmp = `${file}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeSynced(tmp, `${JSON.stringify(record, null, 2)}\n`, "w");
    await rename(tmp, file);
    await syncDir(this.dir);
  }

  async load(key: string): Promise<IssueRecord | undefined> {
    try {
      const text = await readFile(this.fileFor(key), "utf8");
      return RecordSchema.parse(JSON.parse(text)) as IssueRecord;
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  }

  async list(): Promise<IssueRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
    const keys = names
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length))
      .filter((key) => KEY_PATTERN.test(key))
      .sort(compareCodeUnits);
    const records = await Promise.all(keys.map((key) => this.load(key)));
    return records.filter((record): record is IssueRecord => record !== undefined);
  }

  async listUnfinished(): Promise<IssueRecord[]> {
    return (await this.list()).filter((record) => !isTerminal(record.state));
  }
}

export interface LedgerEvent {
  ts: string;
  agent: string;
  key?: string;
  from?: string;
  to?: string;
  kind: string;
  detail: string;
  /** On triage events: who decided, `model` or `rules`. */
  mode?: "model" | "rules";
  /** On `operator_note` events: the time the note is about; `ts` is when it was written. */
  about?: string;
}

export class Ledger {
  readonly file: string;

  constructor(dir: string, date: string) {
    this.file = path.join(dir, "runs", date, "ledger.jsonl");
  }

  /** Appends one JSON line and fsyncs it. Starts a fresh line after a torn write. */
  async append(event: LedgerEvent): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const prefix = (await this.endsMidLine()) ? "\n" : "";
    await writeSynced(this.file, `${prefix}${JSON.stringify(event)}\n`, "a");
  }

  /** All parseable events; a torn (unparseable) line is skipped. */
  async read(): Promise<LedgerEvent[]> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
    return text.split("\n").flatMap(parseLine);
  }

  private async endsMidLine(): Promise<boolean> {
    let handle;
    try {
      handle = await open(this.file, "r");
    } catch (error) {
      if (isNotFound(error)) return false;
      throw error;
    }
    try {
      const { size } = await handle.stat();
      if (size === 0) return false;
      const buffer = Buffer.alloc(1);
      await handle.read(buffer, 0, 1, size - 1);
      return buffer[0] !== 0x0a;
    } finally {
      await handle.close();
    }
  }
}

function parseLine(line: string): LedgerEvent[] {
  if (line.trim() === "") return [];
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null ? [value as LedgerEvent] : [];
  } catch {
    return [];
  }
}
