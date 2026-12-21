import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { worktreeDirProblem } from "./worktree-path.js";

/** The config file the crew and `requeue` read from the project root when `--config` is not given. */
export const DEFAULT_CONFIG_FILE = "proofshift.yml";

export const SEVERITIES = ["INFO", "MINOR", "MAJOR", "CRITICAL", "BLOCKER"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const ISSUE_TYPES = ["CODE_SMELL", "BUG", "VULNERABILITY"] as const;

const VerifyObjectSchema = z.object({
  cmd: z.string().min(1),
  mode: z.enum(["pass", "no-regression"]).default("pass"),
  cwd: z.string().min(1).optional(),
});

const VerifyItemSchema = z.union([
  z.string().min(1).transform((cmd) => ({ cmd, mode: "pass" as const })),
  VerifyObjectSchema,
]);

const IssueFilterSchema = z.object({
  types: z.array(z.enum(ISSUE_TYPES)).default([...ISSUE_TYPES]),
  max_severity: z.enum(SEVERITIES).default("CRITICAL"),
  priority_rules: z.array(z.string()).default([]),
});

const TargetSchema = z.object({
  name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "must be a slug (lowercase letters, digits, dashes)"),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "must look like owner/name"),
  sonar_project: z.string().min(1),
  base_branch: z.string().min(1).default("main"),
  workdir: z.string().min(1).optional(),
  /**
   * Where this target's worktrees live: `<worktree_dir>/<key>`. A relative path is under the project root. Default:
   * `.proofshift/worktrees/<target>`.
   */
  worktree_dir: z.string().min(1).optional(),
  /** Commands run once in a fresh issue worktree before anything else (for example `npm ci`). */
  setup: z.array(z.string().min(1)).default([]),
  /**
   * The one command the fixer may run to check its work, instead of `npm --prefix <pkg> test`. Plain text:
   * the fixer runs with `fail-on-ask`, which refuses `$(...)` and other substitution.
   */
  fixer_test: z.string().min(1).optional(),
  verify_cpu: z.array(VerifyItemSchema).min(1),
  verify_e2e_optional: z.array(VerifyItemSchema).default([]),
  refuse_paths: z.array(z.string()).default([]),
  issue_filter: IssueFilterSchema.prefault({}),
});

const PacingSchema = z.object({
  sonar_poll_seconds: z.number().positive().default(30),
  sonar_timeout_minutes: z.number().positive().default(20),
});

const ConfigSchema = z.object({
  budget_usd: z.number().positive().default(15),
  max_retries_per_issue: z.number().int().min(0).max(5).default(2),
  pacing: PacingSchema.prefault({}),
  targets: z.array(TargetSchema).min(1).superRefine(checkUniqueNames).superRefine(checkWorktreeDirs),
});

type TargetInput = z.infer<typeof TargetSchema>;

function checkUniqueNames(targets: { name: string }[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  targets.forEach((target, index) => {
    if (seen.has(target.name)) {
      ctx.addIssue({
        code: "custom",
        message: `duplicate target name "${target.name}"`,
        path: [index, "name"],
      });
    }
    seen.add(target.name);
  });
}

function checkWorktreeDirs(targets: TargetInput[], ctx: z.RefinementCtx): void {
  targets.forEach((target, index) => {
    const message = worktreeDirProblem(target);
    if (message !== undefined) ctx.addIssue({ code: "custom", message, path: [index, "worktree_dir"] });
  });
}

export type ProofShiftConfig = z.infer<typeof ConfigSchema>;
export type TargetConfig = ProofShiftConfig["targets"][number];
export type VerifyCommand = TargetConfig["verify_cpu"][number];

function formatPath(segments: PropertyKey[]): string {
  if (segments.length === 0) return "(root)";
  return segments.reduce<string>((acc, seg) => {
    if (typeof seg === "number") return `${acc}[${seg}]`;
    const text = String(seg);
    return acc === "" ? text : `${acc}.${text}`;
  }, "");
}

function formatIssues(issues: z.core.$ZodIssue[]): string {
  return issues.map((issue) => `  - ${formatPath(issue.path)}: ${issue.message}`).join("\n");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readYaml(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    throw new Error(`Cannot read config file ${file}: ${errorMessage(error)}`);
  }
  try {
    return parseYaml(text) as unknown;
  } catch (error) {
    throw new Error(`Invalid YAML in ${file}: ${errorMessage(error)}`);
  }
}

export function parseConfig(raw: unknown, source = "config"): ProofShiftConfig {
  const result = ConfigSchema.safeParse(raw ?? {});
  if (!result.success) {
    throw new Error(`Invalid ${source}:\n${formatIssues(result.error.issues)}`);
  }
  return result.data;
}

export async function loadConfig(file: string): Promise<ProofShiftConfig> {
  return parseConfig(await readYaml(file), file);
}

export function isRefusedPath(target: Pick<TargetConfig, "refuse_paths">, filePath: string): boolean {
  const normalized = path.posix.normalize(filePath.replaceAll("\\", "/")).replace(/^\.\//, "");
  return target.refuse_paths.some((glob) => path.posix.matchesGlob(normalized, glob));
}

export function severityRank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}
