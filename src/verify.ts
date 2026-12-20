import { execFile, type ExecException } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { changedFiles, defaultRunner } from "./git.js";

export const VERIFY_TIMEOUT_MS = 10 * 60 * 1000;
export const TIMEOUT_EXIT_CODE = 124;
export const OUTPUT_TAIL_LINES = 40;
export const OUTPUT_TAIL_CHARS = 4000;
const MAX_BUFFER = 64 * 1024 * 1024;
const MAX_LINE_CHARS = 300;
const SAFE_NAME = /^[A-Za-z0-9_.-]+$/;

export type VerifyMode = "pass" | "no-regression";

/** One `verify_cpu` entry; `VerifyCommand` from the config is assignable to it. */
export interface VerifyItem {
  cmd: string;
  mode: VerifyMode;
  cwd?: string | undefined;
}

/** The defects found in one command's output. `count` counts occurrences; `lines` is the normalized set. */
export interface DefectSet {
  count: number;
  lines: string[];
}

export interface BaselineRecord extends DefectSet {
  cmd: string;
  baseSha: string;
  exitCode: number;
  recordedAt: string;
}

export interface VerifyItemResult {
  cmd: string;
  mode: VerifyMode;
  exitCode: number;
  durationMs: number;
  outputTail: string;
  ok: boolean;
  /** `no-regression` only: the defects of the head and of the recorded baseline. */
  head?: DefectSet;
  baseline?: BaselineRecord;
  newDefects?: string[];
  reason?: string;
  /** The command could not be judged: its environment is broken (not a code defect). Never `ok`. */
  error?: string;
  /** A signal ended the command (head or baseline run): an interruption, not a verdict on the change. */
  interrupted?: boolean;
}

export interface VerifyOutcome {
  ok: boolean;
  results: VerifyItemResult[];
  /** Commands left out because the diff does not touch their package. */
  skipped: string[];
  /** Set when a run was broken (baseline or head): the gate could not run, which is not a regression. */
  error?: string;
}

export interface CommandOutput {
  exitCode: number;
  output: string;
  durationMs: number;
  /** Set when a signal ended the command (not its own timeout). */
  signal?: string;
}

/** `bash` reports a child that died of SIGINT or SIGTERM as 128 + the signal number. */
const SIGNAL_EXIT_CODES: readonly number[] = [130, 143];

const INTERRUPTED_PREFIX = "interrupted by";

/** Did a signal end the command (killed, SIGTERM, SIGINT, exit code 130 or 143)? A timeout is not a signal. */
export function wasInterrupted(out: CommandOutput): boolean {
  return out.signal !== undefined || SIGNAL_EXIT_CODES.includes(out.exitCode);
}

/** Runs one shell command in `cwd`. Injected in tests. */
export type CommandRunner = (cmd: string, cwd: string, timeoutMs: number) => Promise<CommandOutput>;

export interface BaseCheckout {
  dir: string;
  /** Links the worktree's installed dependencies into the checkout again. */
  relink?(): Promise<void>;
  dispose(): Promise<void>;
}

export interface VerifyOptions {
  /** Where baselines live: `<baselineDir>/<baseSha>/<hash(cmd)>.json`. */
  baselineDir: string;
  /** The issue key; names the temporary base checkout. */
  key: string;
  baseSha: string;
  /** Run every item, not just those the diff touches. */
  all?: boolean;
  /** Files changed against `baseSha`. Defaults to `git diff` in the worktree. */
  changedFiles?: readonly string[];
  /** Values for `{{name}}` placeholders in commands. */
  vars?: Readonly<Record<string, string>>;
  timeoutMs?: number;
  run?: CommandRunner;
  /** Makes a clean checkout of `baseSha` (with the worktree's dependencies). Called at most once per run. */
  checkoutBase?: (baseSha: string) => Promise<BaseCheckout>;
  now?: () => Date;
}

// ------------------------------------------------------------- running

export const defaultCommandRunner: CommandRunner = (cmd, cwd, timeoutMs) => {
  const started = Date.now();
  return new Promise((resolve) => {
    execFile(
      "bash",
      ["-lc", cmd],
      { cwd, timeout: timeoutMs, maxBuffer: MAX_BUFFER, encoding: "utf8" },
      (error: ExecException | null, stdout, stderr) => {
        const durationMs = Date.now() - started;
        const output = `${stdout}${stderr}`;
        if (error === null) return resolve({ exitCode: 0, output, durationMs });
        if (error.killed === true) {
          return resolve({ exitCode: TIMEOUT_EXIT_CODE, output: `${output}\ntimed out after ${timeoutMs} ms`, durationMs });
        }
        const exitCode = typeof error.code === "number" ? error.code : 1;
        const signal = typeof error.signal === "string" ? { signal: error.signal } : {};
        resolve({ exitCode, output: output || error.message, durationMs, ...signal });
      },
    );
  });
};

// ------------------------------------------------------- defect parsing

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const SILHOUETTE = /Silhouette gate fail for\s+\S+?:\s*\d+\s+audit\(s\),\s*(\d+)\s+defect\(s\)/i;
const DEFECT_WORD = /(?:^|[\s:[(])(?:FAIL(?:ED)?|✗|✘|×)(?=$|[\s:,\])])|\berror\b/i;
const ZERO_COUNT = /(?:^|[^\d.])0\s+(?:fail(?:ed|ures?|ing)?|errors?)\b|\b(?:no|without)\s+errors?\b/i;
const TIMING = /\b\d+(?:\.\d+)?\s*(?:ms|s|sec|secs|seconds|m|min)\b/gi;
const MONEY = /\$\d+(?:\.\d+)?/g;
const POSITION = /:\d+(?::\d+)?/g;
const BARE_NUMBER = /(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g;

function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

/** Drops timings, money, `:line:col` and bare numbers so the same defect reads the same on every run. */
export function normalizeLine(line: string): string {
  return stripAnsi(line)
    .replace(TIMING, "")
    .replace(MONEY, "")
    .replace(POSITION, "")
    .replace(BARE_NUMBER, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LINE_CHARS);
}

function isGenericDefect(line: string): boolean {
  return DEFECT_WORD.test(line) && !ZERO_COUNT.test(line);
}

/** `defects` for a silhouette summary line, or undefined for any other line. */
function silhouetteDefects(line: string): number | undefined {
  const match = SILHOUETTE.exec(line);
  return match === null ? undefined : Number(match[1]);
}

/**
 * Reduces command output to a defect set: the silhouette summary (`N defect(s)`), plus any
 * `FAIL`/`✗`/`error` line. Order and numbers do not matter, only which defects there are.
 */
export function extractDefects(output: string): DefectSet {
  const lines = new Set<string>();
  let count = 0;
  for (const raw of stripAnsi(output).split(/\r?\n/)) {
    const silhouette = silhouetteDefects(raw);
    if (silhouette === 0) continue;
    if (silhouette === undefined && !isGenericDefect(raw)) continue;
    const normalized = normalizeLine(raw);
    if (normalized === "") continue;
    lines.add(normalized);
    count += silhouette ?? 1;
  }
  return { count, lines: [...lines].sort((a, b) => a.localeCompare(b)) };
}

// ------------------------------------------------------- broken runs

const ENV_FAILURES: readonly RegExp[] = [
  /ERR_MODULE_NOT_FOUND/,
  /Cannot find module/i,
  /Cannot find package/i,
  /command not found/i,
  /\bspawn\s+\S+\s+ENOENT\b/,
  /^bash: .*No such file or directory/,
];
const TS_DIAGNOSTIC = /\berror TS\d+/;
const TIMED_OUT = /timed out after \d+ ms/;
const SILHOUETTE_ITEM = /silhouette/i;
const SILHOUETTE_SUMMARY = /Silhouette gate\s+\w+\s+for\s+\S+?:\s*\d+\s+audit\(s\),\s*\d+\s+defect\(s\)/i;

/** The first line that shows an environment failure (missing module or command), not a code defect. */
export function environmentFailure(text: string): string | undefined {
  const found = stripAnsi(text)
    .split(/\r?\n/)
    .find((line) => !TS_DIAGNOSTIC.test(line) && ENV_FAILURES.some((pattern) => pattern.test(line.trim())));
  return found?.trim().slice(0, MAX_LINE_CHARS);
}

/** Why a run is broken (so it says nothing about the code), or undefined for a healthy run. */
export function brokenReason(item: VerifyItem, out: CommandOutput): string | undefined {
  if (wasInterrupted(out)) return `${INTERRUPTED_PREFIX} ${out.signal ?? `exit code ${out.exitCode}`}`;
  if (out.exitCode === TIMEOUT_EXIT_CODE) {
    return stripAnsi(out.output).split(/\r?\n/).findLast((line) => TIMED_OUT.test(line))?.trim() ?? "timed out";
  }
  const failure = environmentFailure(out.output);
  if (failure !== undefined) return failure;
  if (SILHOUETTE_ITEM.test(item.cmd) && out.exitCode !== 0 && !SILHOUETTE_SUMMARY.test(out.output)) {
    return `no summary line in the output (exit code ${out.exitCode})`;
  }
  return undefined;
}

export interface Judgement {
  ok: boolean;
  newDefects: string[];
  reason?: string;
}

/** The head must add no defect line and no defect occurrence, and must not fail where the baseline passed. */
export function judgeNoRegression(
  head: DefectSet & { exitCode: number },
  baseline: DefectSet & { exitCode: number },
): Judgement {
  const known = new Set(baseline.lines);
  const newDefects = head.lines.filter((line) => !known.has(line));
  if (newDefects.length > 0) {
    return { ok: false, newDefects, reason: `${newDefects.length} new defect line(s)` };
  }
  if (head.count > baseline.count) {
    return { ok: false, newDefects, reason: `defect count grew from ${baseline.count} to ${head.count}` };
  }
  if (head.exitCode !== 0 && baseline.exitCode === 0) {
    return { ok: false, newDefects, reason: `exit code ${head.exitCode}, baseline exited 0` };
  }
  if (head.exitCode !== 0 && head.count === 0) {
    return { ok: false, newDefects, reason: `exit code ${head.exitCode} without a recognizable defect` };
  }
  return { ok: true, newDefects };
}

export function outputTail(output: string): string {
  const lines = stripAnsi(output).trimEnd().split(/\r?\n/).slice(-OUTPUT_TAIL_LINES);
  const text = lines.join("\n");
  return text.length > OUTPUT_TAIL_CHARS ? text.slice(text.length - OUTPUT_TAIL_CHARS) : text;
}

// ----------------------------------------------------------- selection

function cleanDir(dir: string): string | undefined {
  const cleaned = path.posix.normalize(dir.replace(/^["']|["']$/g, "").replaceAll("\\", "/")).replace(/\/$/, "");
  return cleaned === "." || cleaned === "" ? undefined : cleaned;
}

/** The package directory an item works in: its `cwd`, else a leading `cd <dir> &&`, else `--prefix <dir>`. */
export function itemPackage(item: VerifyItem): string | undefined {
  if (item.cwd !== undefined) return cleanDir(item.cwd);
  const found = /^\s*cd\s+(\S+)\s*&&/.exec(item.cmd) ?? /--prefix[=\s]+(\S+)/.exec(item.cmd);
  return found?.[1] === undefined ? undefined : cleanDir(found[1]);
}

function touches(pkg: string, changed: readonly string[]): boolean {
  return changed.some((file) => file === pkg || file.startsWith(`${pkg}/`));
}

/**
 * Items with a package run when the diff touches it. Items without one (lint, typecheck, `make` targets)
 * cannot be tied to a package, so they always run.
 */
export function selectItems(
  items: readonly VerifyItem[],
  changed: readonly string[],
  all: boolean,
): { selected: VerifyItem[]; skipped: VerifyItem[] } {
  const selected: VerifyItem[] = [];
  const skipped: VerifyItem[] = [];
  for (const item of items) {
    const pkg = itemPackage(item);
    (all || pkg === undefined || touches(pkg, changed) ? selected : skipped).push(item);
  }
  return { selected, skipped };
}

export function expandVars(cmd: string, vars: Readonly<Record<string, string>> = {}): string {
  return cmd.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) => vars[name] ?? whole);
}

// ------------------------------------------------------------ baseline

const BaselineSchema = z.object({
  cmd: z.string(),
  baseSha: z.string(),
  exitCode: z.number(),
  recordedAt: z.string(),
  count: z.number(),
  lines: z.array(z.string()),
});

function commandHash(item: VerifyItem): string {
  return createHash("sha1").update(`${item.cwd ?? ""}\0${item.cmd}`).digest("hex").slice(0, 16);
}

export function baselineFile(baselineDir: string, baseSha: string, item: VerifyItem): string {
  if (!SAFE_NAME.test(baseSha)) throw new Error(`invalid base sha "${baseSha}"`);
  return path.join(baselineDir, baseSha, `${commandHash(item)}.json`);
}

/** A baseline saved from a crashed run: its lines show an environment failure, or it timed out. */
function isBrokenBaseline(record: BaselineRecord): boolean {
  return record.exitCode === TIMEOUT_EXIT_CODE || environmentFailure(record.lines.join("\n")) !== undefined;
}

async function readBaseline(file: string): Promise<BaselineRecord | undefined> {
  try {
    const record = BaselineSchema.parse(JSON.parse(await readFile(file, "utf8")));
    return isBrokenBaseline(record) ? undefined : record; // missing, corrupt or crashed: record it again
  } catch {
    return undefined;
  }
}

async function writeBaseline(file: string, record: BaselineRecord): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  await rename(tmp, file);
}

// -------------------------------------------------------- base checkout

/** Directories one level below `root` (not hidden, not `node_modules`). */
async function subdirectories(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
    .map((entry) => entry.name);
}

/** Links `node_modules` of the root, of every installed package one level down, and of `packages`. */
async function linkDependencies(worktree: string, checkout: string, packages: readonly string[]): Promise<void> {
  const dirs = new Set(["", ...(await subdirectories(worktree)), ...packages]);
  for (const pkg of dirs) {
    const source = path.join(worktree, pkg, "node_modules");
    const target = path.join(checkout, pkg, "node_modules");
    if (existsSync(source) && !existsSync(target) && existsSync(path.dirname(target))) {
      await symlink(source, target, "dir");
    }
  }
}

/**
 * A detached `git worktree` of `baseSha` in a temp directory. The worktree's installed dependencies are
 * linked in, so commands run without a new `npm ci`.
 */
export async function checkoutBase(
  worktree: string,
  baseSha: string,
  key: string,
  packages: readonly string[] = [],
): Promise<BaseCheckout> {
  const tmp = await mkdtemp(path.join(tmpdir(), `proofshift-base-${key}-`));
  const dir = path.join(tmp, "base");
  try {
    await defaultRunner("git", ["worktree", "add", "--detach", dir, baseSha], { cwd: worktree });
    await linkDependencies(worktree, dir, packages);
  } catch (error) {
    await rm(tmp, { recursive: true, force: true });
    throw error;
  }
  return {
    dir,
    relink: () => linkDependencies(worktree, dir, packages),
    dispose: async () => {
      await defaultRunner("git", ["worktree", "remove", "--force", dir], { cwd: worktree }).catch(() => undefined);
      await rm(tmp, { recursive: true, force: true });
    },
  };
}

// ---------------------------------------------------------- the gate

interface RunContext {
  worktree: string;
  options: VerifyOptions;
  run: CommandRunner;
  timeoutMs: number;
  base: LazyBase;
}

/** Opens the base checkout on first use only: a cached baseline needs none. */
class LazyBase {
  private pending: Promise<BaseCheckout> | undefined;

  constructor(private readonly open: () => Promise<BaseCheckout>) {}

  get(): Promise<BaseCheckout> {
    this.pending ??= this.open();
    return this.pending;
  }

  async dispose(): Promise<void> {
    const checkout = await this.pending?.catch(() => undefined);
    await checkout?.dispose();
  }
}

function inDir(root: string, item: VerifyItem): string {
  return path.resolve(root, item.cwd ?? ".");
}

type BaselineResult = { record: BaselineRecord } | { broken: string };

/** Runs the command in the base checkout; a broken run is retried once with the dependencies linked again. */
async function runInBase(item: VerifyItem, ctx: RunContext): Promise<{ out: CommandOutput; broken?: string }> {
  const checkout = await ctx.base.get();
  const attempt = async (): Promise<{ out: CommandOutput; broken?: string }> => {
    const out = await ctx.run(item.cmd, inDir(checkout.dir, item), ctx.timeoutMs);
    const broken = brokenReason(item, out);
    return broken === undefined ? { out } : { out, broken };
  };
  const first = await attempt();
  if (first.broken === undefined) return first;
  await checkout.relink?.();
  return attempt();
}

async function recordBaseline(item: VerifyItem, ctx: RunContext): Promise<BaselineResult> {
  const { out, broken } = await runInBase(item, ctx);
  if (broken !== undefined) return { broken };
  return {
    record: {
      cmd: item.cmd,
      baseSha: ctx.options.baseSha,
      exitCode: out.exitCode,
      recordedAt: (ctx.options.now?.() ?? new Date()).toISOString(),
      ...extractDefects(out.output),
    },
  };
}

/** The baseline for this command at this base sha: read from disk, or recorded once and saved. A broken one is never saved. */
async function baselineFor(item: VerifyItem, ctx: RunContext): Promise<BaselineResult> {
  const file = baselineFile(ctx.options.baselineDir, ctx.options.baseSha, item);
  const existing = await readBaseline(file);
  if (existing !== undefined) return { record: existing };
  const recorded = await recordBaseline(item, ctx);
  if ("record" in recorded) await writeBaseline(file, recorded.record);
  return recorded;
}

function resultOf(item: VerifyItem, out: CommandOutput, extra: Partial<VerifyItemResult>): VerifyItemResult {
  return {
    cmd: item.cmd,
    mode: item.mode,
    exitCode: out.exitCode,
    durationMs: out.durationMs,
    outputTail: outputTail(out.output),
    ok: false,
    ...(wasInterrupted(out) ? { interrupted: true } : {}),
    ...extra,
  };
}

function errorResult(item: VerifyItem, out: CommandOutput, error: string): VerifyItemResult {
  return resultOf(item, out, { error, reason: error });
}

async function runItem(item: VerifyItem, ctx: RunContext): Promise<VerifyItemResult> {
  const out = await ctx.run(item.cmd, inDir(ctx.worktree, item), ctx.timeoutMs);
  if (item.mode === "pass") {
    return resultOf(item, out, { ok: out.exitCode === 0, ...(out.exitCode === 0 ? {} : { reason: `exit code ${out.exitCode}` }) });
  }
  const headBroken = brokenReason(item, out);
  if (headBroken !== undefined) return errorResult(item, out, `head run broken: ${headBroken}`);
  const head = { ...extractDefects(out.output), exitCode: out.exitCode };
  const found = await baselineFor(item, ctx);
  if ("broken" in found) {
    const result = errorResult(item, out, `baseline broken: ${found.broken}`);
    return found.broken.startsWith(INTERRUPTED_PREFIX) ? { ...result, interrupted: true } : result;
  }
  const baseline = found.record;
  const judgement = judgeNoRegression(head, baseline);
  return resultOf(item, out, {
    ok: judgement.ok,
    head: { count: head.count, lines: head.lines },
    baseline,
    newDefects: judgement.newDefects,
    ...(judgement.reason === undefined ? {} : { reason: judgement.reason }),
  });
}

function expandItem(item: VerifyItem, vars: Readonly<Record<string, string>> | undefined): VerifyItem {
  return { ...item, cmd: expandVars(item.cmd, vars) };
}

/**
 * The behavior gate. Runs the `verify_cpu` items the diff touches (plus the package-less ones), each with a
 * timeout, and judges them by mode. A `no-regression` baseline is recorded once per base sha and reused.
 */
export async function runVerify(
  worktree: string,
  items: readonly VerifyItem[],
  options: VerifyOptions,
): Promise<VerifyOutcome> {
  const changed = options.changedFiles ?? (await changedFiles(worktree, options.baseSha));
  const expanded = items.map((item) => expandItem(item, options.vars));
  const { selected, skipped } = selectItems(expanded, changed, options.all ?? false);
  const packages = expanded.flatMap((item) => itemPackage(item) ?? []);
  const ctx: RunContext = {
    worktree,
    options,
    run: options.run ?? defaultCommandRunner,
    timeoutMs: options.timeoutMs ?? VERIFY_TIMEOUT_MS,
    base: new LazyBase(() =>
      (options.checkoutBase ?? ((sha) => checkoutBase(worktree, sha, options.key, packages)))(options.baseSha),
    ),
  };
  const results: VerifyItemResult[] = [];
  try {
    for (const item of selected) {
      const result = await runItem(item, ctx);
      results.push(result);
      if (result.error !== undefined) break; // the gate cannot judge anything more
    }
  } finally {
    await ctx.base.dispose();
  }
  const error = results.find((result) => result.error !== undefined)?.error;
  return {
    ok: error === undefined && results.every((result) => result.ok),
    results,
    skipped: skipped.map((item) => item.cmd),
    ...(error === undefined ? {} : { error }),
  };
}
