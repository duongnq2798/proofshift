import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  createShellSubagentProfile,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
  type Sandbox,
  type SubagentSessionRecord,
} from "@future-agi/omega-core";
import { z } from "zod";
import type { SonarIssue, SonarRule } from "./sonar.js";

export const TIRION_STDIN_PROMPT = "Do the task given on stdin.";
export const MAX_SESSION_ID_LENGTH = 128;
export const TIMEOUT_MARGIN_S = 60;
export const MAX_RULE_DESCRIPTION_CHARS = 1200;
export const DEFAULT_PROVIDER_PROFILE = "anthropic";
export const DEFAULT_BASE_MODEL = "claude-sonnet-5-5";
export const DEFAULT_TIMEOUT_S = 900;
export const DEFAULT_MAX_MODEL_REQUESTS = 40;
export const DEFAULT_STATE_DIR = ".proofshift";
/** A Tirion that ends this soon without a result file, and says "not found", never started. */
export const NOT_STARTED_WITHIN_MS = 10_000;
export const NO_RESULT_FILE_WARNING = "tirion: no result file (cost unknown)";
export const SANDBOX_LIMIT_RULE =
  "A test that fails only with `Invalid cross-device link` is a sandbox limit, so do not try to fix it; the verifier runs the full suite outside the sandbox.";

const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ENV_PREFIXES = ["TIRION_BUILD_", "TIRION_VORTEX_"];
const ENV_NAMES = ["HOME", "PATH", "TIRION_HOME"];

export type TirionExitClass =
  | "ok"
  | "attempt_failed"
  | "retryable"
  | "unknown_session"
  | "interrupted"
  | "permission_fail"
  /** The Tirion command could not be started at all (not found): an infrastructure error, not an attempt. */
  | "not_started";

export interface TirionArgsOptions {
  worktree: string;
  sessionId: string;
  resultFile: string;
  providerProfile?: string;
  baseModel?: string;
  timeoutS?: number;
  maxModelRequests?: number;
}

export interface FixTarget {
  /** Package directory (relative to the repo root) whose tests may run. */
  pkg: string;
  /** Test files in the same package that may be edited. Defaults to a package-wide description. */
  testFiles?: readonly string[];
  /** The one command the fixer may run to check its work. Defaults to `npm --prefix <pkg> test`. */
  fixerTest?: string;
}

const StructuredSchema = z.object({
  changed_files: z.array(z.string()),
  summary: z.string(),
  behavior_risk: z.string(),
});
export type TirionStructured = z.infer<typeof StructuredSchema>;

const ResultFileSchema = z.object({
  final_text: z.string().optional(),
  outcome: z.object({ status: z.string().optional() }).optional(),
  session_id: z.string().optional(),
  exit_classification: z.string().optional(),
  usage: z
    .object({ session: z.object({ estimated_usd_micros: z.number().optional() }).optional() })
    .optional(),
});
export type TirionResultFile = z.infer<typeof ResultFileSchema>;

export interface TirionRunResult {
  class: TirionExitClass;
  exitCode: number;
  /** The id we chose (`ps-<issueKey>`). */
  sessionId: string;
  /** The `sess_...` id Tirion reports in its result file, for logs only. */
  tirionSessionId: string | undefined;
  /** `null` when Tirion left no result file: the cost is unknown, which is not the same as free. */
  usdMicros: number | null;
  finalText: string;
  structured: TirionStructured | undefined;
  /** For `not_started`: what the command said (for example `spawn tirion ENOENT`). */
  notStartedDetail?: string;
}

type SupervisorApi = Pick<
  SubagentSupervisor,
  "start" | "wait" | "cancel" | "sweepStaleSessions" | "dispose"
>;

export interface TirionDeps {
  supervisor: SupervisorApi;
  sandbox: Sandbox;
  readFile: (file: string) => Promise<string>;
  /** Creates a folder and its parents. Tirion does not create the folder of `--result-file`. */
  mkdir: (dir: string) => Promise<void>;
  /** Deletes a file; missing is fine. Clears the result file of an earlier run. */
  rm: (file: string) => Promise<void>;
}

export interface RunTirionOptions extends TirionArgsOptions {
  /** The full task text, sent on stdin. */
  task: string;
  /** Root of the ProofShift project: sandbox root, and where `.proofshift/` lives. */
  projectRoot?: string;
  /** Environment to pick allowed variables from. Defaults to `process.env`. */
  parentEnv?: NodeJS.ProcessEnv;
  command?: string;
  /** Called with a warning line, for example `tirion: no result file (cost unknown)`. */
  log?: (line: string) => void | Promise<void>;
}

export function validateSessionId(id: string): string {
  if (id.length === 0 || id.length > MAX_SESSION_ID_LENGTH) {
    throw new Error(`Invalid Tirion session id: length must be 1..${MAX_SESSION_ID_LENGTH}`);
  }
  if (id.startsWith("sess_")) {
    throw new Error("Invalid Tirion session id: must not start with 'sess_'");
  }
  if (!SESSION_ID_PATTERN.test(id)) {
    throw new Error("Invalid Tirion session id: use ASCII letters, digits, '.', '_' or '-'");
  }
  return id;
}

export function buildTirionArgs(opts: TirionArgsOptions): string[] {
  return [
    "--prompt",
    TIRION_STDIN_PROMPT,
    "--cd",
    opts.worktree,
    "--session-id",
    validateSessionId(opts.sessionId),
    "--resume-existing",
    "--build-provider-profile",
    opts.providerProfile ?? DEFAULT_PROVIDER_PROFILE,
    "--build-base-model",
    opts.baseModel ?? DEFAULT_BASE_MODEL,
    "--format",
    "result-json",
    "--result-file",
    opts.resultFile,
    "--prompt-permission-mode",
    "fail-on-ask",
    "--timeout",
    String(opts.timeoutS ?? DEFAULT_TIMEOUT_S),
    "--max-model-requests",
    String(opts.maxModelRequests ?? DEFAULT_MAX_MODEL_REQUESTS),
  ];
}

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
};

function stripTags(html: string): string {
  let out = "";
  let pos = 0;
  while (pos < html.length) {
    const open = html.indexOf("<", pos);
    if (open === -1) break;
    const close = html.indexOf(">", open + 1);
    if (close === -1) break;
    out += `${html.slice(pos, open)} `;
    pos = close + 1;
  }
  return out + html.slice(pos);
}

export function trimRuleDescription(html: string, maxChars = MAX_RULE_DESCRIPTION_CHARS): string {
  const text = stripTags(html)
    .replace(/&(?:lt|gt|quot|#39|nbsp|amp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
  return text.length > maxChars ? `${text.slice(0, maxChars).trimEnd()}…` : text;
}

function allowedFilesSection(issue: SonarIssue, target: FixTarget): string[] {
  const tests =
    target.testFiles && target.testFiles.length > 0
      ? target.testFiles.map((file) => `- ${file}`)
      : [`- test files inside the package directory \`${target.pkg}\``];
  return [`- ${issue.filePath} (the file with the issue)`, ...tests];
}

export function buildFixPrompt(issue: SonarIssue, rule: SonarRule, target: FixTarget): string {
  const location = issue.line === undefined ? issue.filePath : `${issue.filePath}:${issue.line}`;
  return [
    "Fix exactly one SonarQube issue in this repository.",
    "",
    `Rule: ${rule.key} — ${rule.name}`,
    `Rule description: ${trimRuleDescription(rule.htmlDesc)}`,
    `Location: ${location}`,
    `Message: ${issue.message}`,
    "",
    "You may change only these files:",
    ...allowedFilesSection(issue, target),
    "",
    "The only command you may run to check your work is exactly:",
    target.fixerTest ?? `npm --prefix ${target.pkg} test`,
    "",
    "Rules:",
    "- Change nothing else. Do not change behavior.",
    "- Do not commit.",
    `- ${SANDBOX_LIMIT_RULE}`,
    "",
    "End your answer with a JSON block in a ```json fence:",
    '{"changed_files": ["..."], "summary": "...", "behavior_risk": "..."}',
  ].join("\n");
}

export function parseStructured(finalText: string): TirionStructured | undefined {
  const blocks = [...finalText.matchAll(/```(?:json)?([\s\S]*?)```/g)];
  for (const block of blocks.reverse()) {
    try {
      const parsed = StructuredSchema.safeParse(JSON.parse(block[1] ?? ""));
      if (parsed.success) return parsed.data;
    } catch {
      // not JSON; try the previous block
    }
  }
  return undefined;
}

function classifyByResult(result: TirionResultFile | undefined): TirionExitClass {
  switch (result?.exit_classification) {
    case "permission_fail":
      return "permission_fail";
    case "connection_lost":
      return "retryable";
    case "cancelled":
      return "interrupted";
    default:
      return "attempt_failed";
  }
}

export function classifyTirionExit(code: number, result?: TirionResultFile): TirionExitClass {
  switch (code) {
    case 0:
      return "ok";
    case 1:
      return classifyByResult(result);
    case 3:
      return "unknown_session";
    case 75:
      return "retryable";
    case 130:
    case 143:
      return "interrupted";
    default:
      return "attempt_failed";
  }
}

export function buildTirionEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value === undefined) continue;
    if (ENV_NAMES.includes(name) || ENV_PREFIXES.some((prefix) => name.startsWith(prefix))) {
      env[name] = value;
    }
  }
  return env;
}

export function createTirionDeps(projectRoot: string): TirionDeps {
  const store = new FileSubagentSessionStore(
    path.join(projectRoot, DEFAULT_STATE_DIR, "subagents.json"),
  );
  return {
    supervisor: new SubagentSupervisor({ store }),
    sandbox: new LocalSandbox({ mode: "local", root: projectRoot, inheritEnv: false }),
    readFile: (file) => readFile(file, "utf8"),
    mkdir: async (dir) => {
      await mkdir(dir, { recursive: true });
    },
    rm: (file) => rm(file, { force: true }),
  };
}

export async function sweepOnStartup(
  supervisor: Pick<SubagentSupervisor, "sweepStaleSessions">,
): Promise<readonly SubagentSessionRecord[]> {
  return supervisor.sweepStaleSessions();
}

async function readResultFile(
  deps: TirionDeps,
  file: string,
): Promise<TirionResultFile | undefined> {
  try {
    const parsed = ResultFileSchema.safeParse(JSON.parse(await deps.readFile(file)));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

const NOT_FOUND_OUTPUT = /\bENOENT\b|command not found|: not found\b/i;
const EXIT_COMMAND_NOT_FOUND = 127;

/**
 * What the command said when it never started: it exited within the first seconds, left no result file, and
 * its output says the command was not found (ENOENT, exit 127 or "command not found"). Otherwise undefined.
 */
export function notStartedDetail(session: SubagentSessionRecord, result: TirionResultFile | undefined): string | undefined {
  const run = session.result;
  if (result !== undefined || run === undefined || run.timedOut || run.cancelled) return undefined;
  if (run.durationMs > NOT_STARTED_WITHIN_MS) return undefined;
  const output = `${run.stderr}\n${run.stdout}`.trim();
  if (run.exitCode !== EXIT_COMMAND_NOT_FOUND && !NOT_FOUND_OUTPUT.test(output)) return undefined;
  return output === "" ? `exit ${run.exitCode}` : (output.split("\n")[0] ?? output).trim();
}

function classifyRun(session: SubagentSessionRecord, result: TirionResultFile | undefined) {
  if (notStartedDetail(session, result) !== undefined) return "not_started";
  const status = session.result?.status ?? session.status;
  if (status === "timed_out" || status === "cancelled") return "interrupted";
  if (session.result === undefined) return "attempt_failed";
  return classifyTirionExit(session.result.exitCode, result);
}

/** The cost Tirion reported; `null` (unknown) when there is no result file, `0` when the file says nothing about cost. */
function costOf(result: TirionResultFile | undefined): number | null {
  if (result === undefined) return null;
  return result.usage?.session?.estimated_usd_micros ?? 0;
}

export async function runTirion(
  opts: RunTirionOptions,
  deps?: TirionDeps,
): Promise<TirionRunResult> {
  const projectRoot = path.resolve(opts.projectRoot ?? process.cwd());
  const d = deps ?? createTirionDeps(projectRoot);
  const resultFile = path.resolve(projectRoot, opts.resultFile);
  await d.mkdir(path.dirname(resultFile));
  await d.rm(resultFile);
  const worktree = path.resolve(projectRoot, opts.worktree);
  const timeoutS = opts.timeoutS ?? DEFAULT_TIMEOUT_S;
  const profile = createShellSubagentProfile({
    id: opts.sessionId,
    name: `tirion ${opts.sessionId}`,
    command: opts.command ?? "tirion",
    args: buildTirionArgs({ ...opts, worktree, timeoutS, resultFile }),
    env: buildTirionEnv(opts.parentEnv ?? process.env),
    timeoutMs: (timeoutS + TIMEOUT_MARGIN_S) * 1000,
  });
  const started = await d.supervisor.start({
    task: opts.task,
    profile,
    sandbox: d.sandbox,
    cwd: worktree,
  });
  const session = await d.supervisor.wait(started.id);
  const result = await readResultFile(d, resultFile);
  const finalText = result?.final_text ?? "";
  const notStarted = notStartedDetail(session, result);
  if (result === undefined && notStarted === undefined) await opts.log?.(NO_RESULT_FILE_WARNING);
  return {
    class: classifyRun(session, result),
    exitCode: session.result?.exitCode ?? -1,
    sessionId: opts.sessionId,
    tirionSessionId: result?.session_id,
    // A command that never started cost nothing: 0, not the "unknown" estimate.
    usdMicros: notStarted === undefined ? costOf(result) : 0,
    finalText,
    structured: parseStructured(finalText),
    ...(notStarted === undefined ? {} : { notStartedDetail: notStarted }),
  };
}
