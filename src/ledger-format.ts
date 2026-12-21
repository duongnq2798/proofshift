/** `key=value` details of ledger events: written by the crew and the workflow, read back by the morning report. */

/**
 * `target=timber ncloc=1200 bugs=3 quality_gate=OK`; metrics Sonar did not return are left out. `qualityGate` is the
 * target's base branch gate (`OK`, `ERROR`, `NONE`, or `unknown` when it could not be read); omitted when not asked.
 */
export function formatMeasuresDetail(target: string, measures: Readonly<Record<string, string>>, qualityGate?: string): string {
  const pairs = Object.entries(measures).map(([metric, value]) => `${metric}=${value}`);
  const gate = qualityGate === undefined ? [] : [`quality_gate=${qualityGate}`];
  return [`target=${target}`, ...pairs, ...gate].join(" ");
}

/** Every `word=value` pair (value without spaces) in a detail; the first occurrence of a word wins. */
export function parseKeyValues(detail: string): Map<string, string> {
  const pairs = new Map<string, string>();
  // Candidates start only at the beginning of a `[\w-]` run, so a long run without `=` is scanned once.
  const candidate = /(?<![\w-])([\w-]+)=(\S*)/g;
  let match = candidate.exec(detail);
  while (match !== null) {
    const [, run, value] = match;
    const start = run === undefined ? -1 : run.search(/[A-Za-z_]/);
    if (run === undefined || value === undefined || start < 0) {
      candidate.lastIndex = match.index + 1;
    } else {
      const name = run.slice(start);
      if (!pairs.has(name)) pairs.set(name, value);
    }
    match = candidate.exec(detail);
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
