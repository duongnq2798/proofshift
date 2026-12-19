/** `key=value` details of ledger events: written by the crew and the workflow, read back by the morning report. */

/** `target=timber ncloc=1200 bugs=3`; metrics Sonar did not return are left out. */
export function formatMeasuresDetail(target: string, measures: Readonly<Record<string, string>>): string {
  const pairs = Object.entries(measures).map(([metric, value]) => `${metric}=${value}`);
  return [`target=${target}`, ...pairs].join(" ");
}

/** Every `word=value` pair (value without spaces) in a detail; the first occurrence of a word wins. */
export function parseKeyValues(detail: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const match of detail.matchAll(/([A-Za-z_][\w-]*)=(\S*)/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined && !pairs.has(name)) pairs.set(name, value);
  }
  return pairs;
}

/** `pr=12 status=ERROR failed=new_violations,new_coverage` */
export function formatGateDetail(prNumber: number, status: string, failedMetrics: readonly string[]): string {
  return `pr=${prNumber} status=${status} failed=${failedMetrics.length === 0 ? "none" : failedMetrics.join(",")}`;
}

/** `pr=12 file=src/a.ts base=40 head=31` */
export function formatComplexityDetail(prNumber: number, file: string, base: number, head: number): string {
  return `pr=${prNumber} file=${file} base=${base} head=${head}`;
}
