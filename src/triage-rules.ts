import path from "node:path";
import type { ModelProvider } from "@future-agi/omega-core";
import { severityRank, type Severity, type TargetConfig } from "./config.js";
import { shortRule } from "./crew-log.js";
import { createDeterministicProvider, type TriageDecision } from "./triage.js";

/**
 * Rule-based Triage (`crew --triage rules`). It stands in for the model only: the Omega Triage agent, its
 * handoffs and the `needs_human` approval policy are the same. Decisions, first match wins:
 *
 * 1. `needs_human` when the file path or the message points at auth, crypto, CI or deployment;
 * 2. `needs_human` when the file is a `refuse_paths` file, or sits in the directory a `refuse_paths` glob names;
 * 3. `needs_human` for `typescript:S4036` (PATH), unless the file is under `test/` or `scripts/`;
 * 4. `needs_human` for a VULNERABILITY above MAJOR;
 * 5. `fixer` for the known mechanical rules and for every CODE_SMELL;
 * 6. `fixer` for everything else ("no rule matched; default to trying").
 */
export const RULES_PROVIDER_ID = "proofshift-rules";
export const DEFAULT_REASON = "no rule matched; default to trying";
export const MECHANICAL_RULES: readonly string[] = ["S2871", "S8786", "S2310", "S7737", "S5145"];
const PATH_RULE = "S4036";
const SAFE_PATH_DIRS = ["test/", "scripts/"];

const SENSITIVE_AREAS: readonly { name: string; path: RegExp; message: RegExp }[] = [
  {
    name: "auth",
    path: /(?:^|[/._-])(?:auth(?:entication|orization|n|z)?|oauth|login|logout|session|jwt|passw\w*|credentials?|secrets?)(?:$|[/._-])/i,
    message: /\b(?:authenticat\w*|authoriz\w*|oauth|jwt|passw\w*|credentials?)\b/i,
  },
  {
    name: "crypto",
    path: /(?:^|[/._-])(?:crypto\w*|cipher|encrypt\w*|decrypt\w*|hmac|tls|ssl|certs?)(?:$|[/._-])/i,
    message: /\b(?:crypto\w*|cipher\w*|encrypt\w*|decrypt\w*|hmac|certificate)\b/i,
  },
  {
    name: "CI",
    path: /^\.github\/|^\.circleci\/|(?:^|\/)(?:\.gitlab-ci\.ya?ml|Jenkinsfile)$/,
    message: /\b(?:ci\/cd|github actions?|workflow file)\b/i,
  },
  {
    name: "deployment",
    path: /(?:^|[/._-])(?:deploy\w*|dockerfile|docker-compose|helm|terraform|k8s|kubernetes)(?:$|[/._-])/i,
    message: /\b(?:deploy\w*|kubernetes)\b/i,
  },
];

/** The facts Triage's prompt carries about one issue. */
export interface RuleFacts {
  rule: string;
  severity: string;
  type: string | undefined;
  target: string | undefined;
  message: string;
  file: string;
}

function headerOf(prompt: string): string[] {
  const end = prompt.indexOf("\n\nCode around the issue:");
  return (end === -1 ? prompt : prompt.slice(0, end)).split("\n");
}

function field(lines: readonly string[], name: string, last = false): string | undefined {
  const prefix = `${name}: `;
  const found = last ? lines.findLast((line) => line.startsWith(prefix)) : lines.find((line) => line.startsWith(prefix));
  return found?.slice(prefix.length);
}

/** Reads the prompt `buildTriageInput` writes back into the facts it was built from. */
export function parseTriagePrompt(prompt: string): RuleFacts {
  const lines = headerOf(prompt);
  const ruleLine = field(lines, "Rule") ?? "";
  const file = field(lines, "File", true) ?? "";
  return {
    rule: /^\S+/.exec(ruleLine)?.[0] ?? "",
    severity: /severity (\w+)/.exec(ruleLine)?.[1] ?? "",
    type: field(lines, "Type"),
    target: field(lines, "Target"),
    message: field(lines, "Message") ?? "",
    file: file.replace(/:\d+$/, ""),
  };
}

function staticDir(glob: string): string {
  const parts = glob.replace(/^\.\//, "").split("/");
  const fixed: string[] = [];
  for (const part of parts.slice(0, -1)) {
    if (/[*?[{]/.test(part)) break;
    fixed.push(part);
  }
  return fixed.join("/");
}

/** A refused file, or any file under the directory a `refuse_paths` glob names (`.github/workflows/**` covers that folder). */
export function nearRefusedPath(refusePaths: readonly string[], file: string): boolean {
  const normalized = file.replace(/^\.\//, "");
  return refusePaths.some((glob) => {
    if (path.posix.matchesGlob(normalized, glob.replace(/^\.\//, ""))) return true;
    const dir = staticDir(glob);
    return dir !== "" && normalized.startsWith(`${dir}/`);
  });
}

function sensitiveArea(facts: RuleFacts): string | undefined {
  return SENSITIVE_AREAS.find((area) => area.path.test(facts.file) || area.message.test(facts.message))?.name;
}

function needsHuman(reason: string): TriageDecision {
  return { route: "needs_human", reason };
}

function inSafeDir(file: string): boolean {
  return SAFE_PATH_DIRS.some((dir) => file.startsWith(dir));
}

function isMechanical(facts: RuleFacts): boolean {
  return MECHANICAL_RULES.includes(shortRule(facts.rule)) || facts.type === "CODE_SMELL";
}

function riskyVulnerability(facts: RuleFacts): boolean {
  if (facts.type !== "VULNERABILITY") return false;
  const rank = severityRank(facts.severity as Severity);
  return rank > severityRank("MAJOR");
}

/** The decision for one issue; `refusePaths` are the issue's target's. */
export function decideByRules(facts: RuleFacts, refusePaths: readonly string[] = []): TriageDecision {
  const area = sensitiveArea(facts);
  if (area !== undefined) return needsHuman(`rules: touches ${area} (${facts.file})`);
  if (nearRefusedPath(refusePaths, facts.file)) return needsHuman(`rules: next to a refused path (${facts.file})`);
  if (shortRule(facts.rule) === PATH_RULE && !inSafeDir(facts.file)) {
    return needsHuman(`rules: ${PATH_RULE} (PATH) outside test/ and scripts/`);
  }
  if (riskyVulnerability(facts)) return needsHuman(`rules: ${facts.severity} vulnerability needs a human`);
  if (isMechanical(facts)) return { route: "fixer", reason: `rules: ${shortRule(facts.rule)} is a mechanical fix` };
  return { route: "fixer", reason: DEFAULT_REASON };
}

/** The rule provider: each target's own `refuse_paths` apply to that target's issues. */
export function createRulesTriageProvider(targets: readonly Pick<TargetConfig, "name" | "refuse_paths">[]): ModelProvider {
  const refuse = new Map(targets.map((target) => [target.name, target.refuse_paths]));
  return createDeterministicProvider(RULES_PROVIDER_ID, (prompt) => {
    const facts = parseTriagePrompt(prompt);
    return decideByRules(facts, refuse.get(facts.target ?? "") ?? []);
  });
}
