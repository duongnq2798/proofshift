import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  AnthropicMessagesProvider,
  agent,
  createOmega,
  estimateHardRequestInputTokens,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
  type RunOutput,
} from "@future-agi/omega-core";
import { TRIAGE_MODEL } from "./budget.js";
import { writeJsonAtomic } from "./workflow.js";
import type { IssueRecord } from "./state.js";
import { shortRule } from "./crew-log.js";
import type { VerifyItem } from "./verify.js";

export const TRIAGE_ROUTES = ["fixer", "needs_human", "skip"] as const;
export type TriageRoute = (typeof TRIAGE_ROUTES)[number];

export const EXCERPT_LINES = 40;
export const NEEDS_HUMAN_PURPOSE = "change needs a human decision";

export interface TriageDecision {
  route: TriageRoute;
  /** The agent's own reason; it becomes the REFUSED reason for the two routes that stop here. */
  reason: string;
}

/** What Triage reads about one issue. */
export interface TriageInput {
  record: IssueRecord;
  message: string;
  /** Sonar's issue type (`CODE_SMELL`, `BUG`, `VULNERABILITY`), when known. */
  type?: string;
  /** About 40 numbered lines of the file around the issue. */
  excerpt: string;
  verify: readonly VerifyItem[];
}

const TRIAGE_INSTRUCTIONS = [
  "You triage one SonarQube issue before an automated fixer touches the code.",
  "Read the rule, the message, the file path, the code excerpt and the list of behavior checks.",
  "Then call the omega_handoff tool exactly once, with a one-sentence reason:",
  "- fixer: the change is small, local and safe to try; the listed checks would catch a behavior change.",
  "- needs_human: fixing it changes behavior, public APIs, security posture or needs a design decision.",
  "- skip: not worth a change, for example a false positive or a rule the code intentionally breaks.",
  "Never write the fix yourself. Do not answer in prose before the handoff.",
].join("\n");

const TERMINAL_INSTRUCTIONS = "Reply with the single word: noted.";

// ------------------------------------------------------------- the input

/** About 40 numbered lines centred on `line` (the start of the file when `line` is 0). */
export function excerptAround(source: string, line: number, size = EXCERPT_LINES): string {
  const lines = source.split("\n");
  const first = Math.max(0, Math.min(line - 1 - Math.floor(size / 2), lines.length - size));
  return lines
    .slice(first, first + size)
    .map((text, index) => `${String(first + index + 1).padStart(4)}  ${text}`)
    .join("\n");
}

function verifyLine(item: VerifyItem): string {
  return `- ${item.cmd}${item.mode === "no-regression" ? " (no new defects allowed)" : ""}`;
}

export function buildTriageInput(input: TriageInput): string {
  const { record } = input;
  const where = record.line > 0 ? `${record.filePath}:${record.line}` : record.filePath;
  return [
    `Rule: ${record.rule} (${shortRule(record.rule)}), severity ${record.severity}`,
    ...(input.type === undefined ? [] : [`Type: ${input.type}`]),
    `Target: ${record.target}`,
    `Message: ${input.message}`,
    `File: ${where}`,
    "",
    "Code around the issue:",
    input.excerpt,
    "",
    "Behavior checks that run before anything is merged:",
    ...input.verify.map(verifyLine),
  ].join("\n");
}

// ----------------------------------------------------------- the agents

export function isRoute(value: unknown): value is TriageRoute {
  return TRIAGE_ROUTES.includes(value as TriageRoute);
}

/**
 * The triage app: `triage` hands off to `fixer`, `needs_human` or `skip`. The `needs_human` route requires
 * approval, and nobody approves overnight, so a handoff to it stays blocked. The three targets answer on
 * Omega's free `echo` model, so a hop costs nothing.
 */
export function createTriageApp(provider: ModelProvider) {
  const terminal = (id: TriageRoute, name: string) =>
    agent({ id, name, instructions: TERMINAL_INSTRUCTIONS, model: "echo" });
  return createOmega({
    providers: [provider],
    agents: [
      agent({
        id: "triage",
        name: "Triage",
        instructions: TRIAGE_INSTRUCTIONS,
        model: provider.id,
        handoffs: [...TRIAGE_ROUTES],
        handoffPolicies: [{ toAgentId: "needs_human", requireApproval: true, purpose: NEEDS_HUMAN_PURPOSE }],
      }),
      terminal("fixer", "Fixer"),
      terminal("needs_human", "Needs human"),
      terminal("skip", "Skip"),
    ],
  });
}

interface HandoffCall {
  agent: string;
  reason: string;
}

/** The `omega_handoff` call the triage agent made, read from the transcript (the routed run keeps it). */
export function lastHandoffCall(output: Pick<RunOutput, "messages">): HandoffCall | undefined {
  for (const message of [...(output.messages ?? [])].reverse()) {
    const call = message.toolCalls?.findLast((item) => item.name === "omega_handoff");
    if (call === undefined) continue;
    const { agent: target, reason } = call.arguments as { agent?: unknown; reason?: unknown };
    return { agent: String(target ?? ""), reason: typeof reason === "string" ? reason : "" };
  }
  return undefined;
}

function blockedTarget(output: RunOutput): { toAgentId?: string; reason?: string } | undefined {
  return output.metadata?.["handoffBlocked"] as { toAgentId?: string; reason?: string } | undefined;
}

function lastHop(output: RunOutput): string | undefined {
  const chain = output.metadata?.["handoffChain"] as string[] | undefined;
  return chain?.at(-1);
}

/** Reads `metadata.handoffChain` / `metadata.handoffBlocked`; anything unclear is a refusal, never a fix. */
export function decisionFromOutput(output: RunOutput): TriageDecision {
  const call = lastHandoffCall(output);
  const blocked = blockedTarget(output);
  if (blocked !== undefined) {
    const route = isRoute(blocked.toAgentId) ? blocked.toAgentId : "needs_human";
    return { route, reason: call?.reason || blocked.reason || "blocked handoff" };
  }
  const hop = lastHop(output);
  if (isRoute(hop)) return { route: hop, reason: call?.reason ?? "" };
  return { route: "skip", reason: "triage made no handoff" };
}

/** Who made a triage decision: the Anthropic model, or the deterministic rule provider. */
export type TriageMode = "model" | "rules";

export interface Triager {
  /** Recorded on every triage ledger event, so a rules decision is never shown as a model decision. */
  readonly mode: TriageMode;
  decide(input: TriageInput): Promise<TriageDecision>;
}

/** Runs the Omega triage app: one run per issue, one handoff at most. */
export function createTriager(provider: ModelProvider, mode: TriageMode = "model"): Triager {
  const app = createTriageApp(provider);
  return {
    mode,
    async decide(input) {
      const output = await app.run("triage", buildTriageInput(input), { maxHandoffs: 1 });
      return decisionFromOutput(output);
    },
  };
}

// ------------------------------------------------------------ providers

function lastUserText(request: ModelRequest): string {
  const message = request.messages.findLast((item) => item.role === "user");
  if (message === undefined) return "";
  return typeof message.content === "string" ? message.content : JSON.stringify(message.content);
}

/**
 * A provider that decides without a network or a model: it calls `omega_handoff` with the route `choose`
 * picks, then answers `noted`. The Omega agents, handoffs and approval policy around it are the real ones.
 */
export function createDeterministicProvider(id: string, choose: (prompt: string) => TriageDecision): ModelProvider {
  return {
    id,
    supports: ["text"],
    billing: "free",
    // Omega's spend ledger refuses a provider that declares neither an output-token cap nor an input estimator.
    honorsMaxOutputTokens: true,
    hardBudget: { estimateInputTokens: (request) => estimateHardRequestInputTokens(request.messages, request.tools) },
    generate(request): Promise<ModelResponse> {
      if (request.messages.some((message) => message.role === "tool")) {
        return Promise.resolve({ content: "noted" } as ModelResponse);
      }
      const { route, reason } = choose(lastUserText(request));
      const call = { id: "call_1", name: "omega_handoff", arguments: { agent: route, reason } };
      return Promise.resolve({ content: "", toolCalls: [call] } as ModelResponse);
    },
  };
}

/** For tests and for a dry run with no provider key. */
export function createFakeTriageProvider(
  choose: (prompt: string) => TriageDecision = () => ({ route: "fixer", reason: "fake triage: safe to try" }),
): ModelProvider {
  return createDeterministicProvider(TRIAGE_MODEL, choose);
}

/**
 * The real Triage model: Anthropic Messages with `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`).
 * Undefined when neither is set. A credential stored by `omega login` belongs to the Omega CLI and is not
 * exposed by `@future-agi/omega-core`, so it is not read here.
 */
export function createAnthropicTriageProvider(env: NodeJS.ProcessEnv): ModelProvider | undefined {
  const key = env["ANTHROPIC_API_KEY"]?.trim() || env["ANTHROPIC_AUTH_TOKEN"]?.trim();
  if (!key) return undefined;
  const baseUrl = env["ANTHROPIC_BASE_URL"]?.trim();
  return new AnthropicMessagesProvider({
    id: TRIAGE_MODEL,
    model: TRIAGE_MODEL,
    authMode: "apiKey",
    token: () => key,
    ...(baseUrl ? { baseUrl } : {}),
  });
}

// ------------------------------------------------------------ the store

/** Where `fixer` decisions are kept, so a restart does not pay for triage twice. */
export interface TriageStore {
  load(key: string): Promise<TriageDecision | undefined>;
  save(key: string, decision: TriageDecision): Promise<void>;
  /** Forgets the decision, so the next crew start asks Triage again. Missing is fine. */
  delete(key: string): Promise<void>;
}

export class FileTriageStore implements TriageStore {
  constructor(private readonly dir: string) {}

  async load(key: string): Promise<TriageDecision | undefined> {
    try {
      const value = JSON.parse(await readFile(path.join(this.dir, `${key}.json`), "utf8")) as Partial<TriageDecision>;
      return isRoute(value.route) ? { route: value.route, reason: value.reason ?? "" } : undefined;
    } catch {
      return undefined;
    }
  }

  async save(key: string, decision: TriageDecision): Promise<void> {
    await writeJsonAtomic(path.join(this.dir, `${key}.json`), decision);
  }

  async delete(key: string): Promise<void> {
    await rm(path.join(this.dir, `${key}.json`), { force: true });
  }
}

export class MemoryTriageStore implements TriageStore {
  private readonly decisions = new Map<string, TriageDecision>();

  load(key: string): Promise<TriageDecision | undefined> {
    return Promise.resolve(this.decisions.get(key));
  }

  save(key: string, decision: TriageDecision): Promise<void> {
    this.decisions.set(key, decision);
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.decisions.delete(key);
    return Promise.resolve();
  }
}
