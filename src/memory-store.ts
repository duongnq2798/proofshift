import { isTerminal, type IssueRecord } from "./state.js";
import type { CheckpointStore } from "./store.js";

/** What the crew needs from a checkpoint store; `CheckpointStore` and `MemoryStore` both fit. */
export type RecordStore = Pick<CheckpointStore, "load" | "save" | "list" | "listUnfinished">;

/** Holds records in memory only: the `--dry-run` store, so a dry run leaves nothing on disk. */
export class MemoryStore implements RecordStore {
  private readonly records = new Map<string, IssueRecord>();

  save(record: IssueRecord): Promise<void> {
    this.records.set(record.key, record);
    return Promise.resolve();
  }

  load(key: string): Promise<IssueRecord | undefined> {
    return Promise.resolve(this.records.get(key));
  }

  list(): Promise<IssueRecord[]> {
    return Promise.resolve([...this.records.values()].sort((a, b) => a.key.localeCompare(b.key)));
  }

  async listUnfinished(): Promise<IssueRecord[]> {
    return (await this.list()).filter((record) => !isTerminal(record.state));
  }
}
