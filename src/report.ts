import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.js";
import { localDate } from "./crew-log.js";
import type { Runner } from "./git.js";
import { buildDocument } from "./report-document.js";
import { renderHtml } from "./report-html.js";
import { renderMarkdown } from "./report-markdown.js";
import { describeError } from "./retry.js";
import { collectSonarFacts, type ReportSonar } from "./report-sonar.js";
import type { ReportDocument, ReportInput, ReportTarget } from "./report-types.js";
import { SonarClient } from "./sonar.js";
import { CheckpointStore, Ledger, type LedgerEvent } from "./store.js";
import { DEFAULT_STATE_DIR } from "./tirion.js";

export const REPORT_USAGE = "usage: report [--date YYYY-MM-DD] [--discord-webhook-env NAME] [--config proofshift.yml]";
const DISCORD_LIMIT = 1900;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface ReportArgs {
  date?: string;
  discordWebhookEnv?: string;
  config: string;
}

function checkDate(value: string): string {
  const real = DATE_PATTERN.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  if (!real) throw new Error(`--date must be a real date as YYYY-MM-DD, got "${value}"`);
  return value;
}

function checkEnvName(value: string): string {
  if (!ENV_NAME_PATTERN.test(value)) {
    throw new Error(`--discord-webhook-env takes the NAME of an environment variable, got "${value}"`);
  }
  return value;
}

/** The arguments after `npm run report --`. Throws a readable error on anything unknown or malformed. */
export function parseReportArgs(argv: readonly string[]): ReportArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: { date: { type: "string" }, "discord-webhook-env": { type: "string" }, config: { type: "string" } },
    allowPositionals: false,
  });
  return {
    config: values.config ?? "proofshift.yml",
    ...(values.date === undefined ? {} : { date: checkDate(values.date) }),
    ...(values["discord-webhook-env"] === undefined ? {} : { discordWebhookEnv: checkEnvName(values["discord-webhook-env"]) }),
  };
}

export interface BuiltReport {
  markdown: string;
  html: string;
  document: ReportDocument;
}

/** Both outputs come from one document, so they say the same thing. */
export function buildReport(input: ReportInput): BuiltReport {
  const document = buildDocument(input);
  return { markdown: renderMarkdown(document), html: renderHtml(document), document };
}

// ------------------------------------------------------------ the inputs

async function readTargets(configFile: string, warnings: string[]): Promise<ReportTarget[]> {
  try {
    const config = await loadConfig(configFile);
    return config.targets.map((target) => ({ name: target.name, repo: target.repo, sonarProject: target.sonar_project, baseBranch: target.base_branch }));
  } catch (error) {
    warnings.push(`no links: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

/** The events of every day's ledger under `runs/`, to know when each record was queued. */
async function readAllLedgers(root: string): Promise<LedgerEvent[]> {
  let names: string[];
  try {
    names = await readdir(path.join(root, "runs"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const days = names.filter((name) => DATE_PATTERN.test(name)).sort((a, b) => a.localeCompare(b));
  return (await Promise.all(days.map((day) => new Ledger(root, day).read()))).flat();
}

export interface LoadedInput {
  input: ReportInput;
  warnings: string[];
}

/** The night's ledger, the checkpoints of the issues it mentions, and the targets of the config. */
export async function loadReportInput(options: {
  root: string;
  date: string;
  configFile: string;
  offsetMinutes: number;
}): Promise<LoadedInput> {
  const warnings: string[] = [];
  const ledger = new Ledger(options.root, options.date);
  const events = await ledger.read();
  if (events.length === 0) warnings.push(`no ledger events in ${ledger.file}: every value will say unknown`);
  const allEvents = await readAllLedgers(options.root);
  const keys = new Set(events.flatMap((event) => (event.key === undefined ? [] : [event.key])));
  const saved = await new CheckpointStore(path.join(options.root, DEFAULT_STATE_DIR, "checkpoints")).list();
  const input: ReportInput = {
    date: options.date,
    events,
    allEvents,
    records: saved.filter((record) => keys.has(record.key)),
    targets: await readTargets(path.resolve(options.root, options.configFile), warnings),
    offsetMinutes: options.offsetMinutes,
  };
  return { input, warnings };
}

// --------------------------------------------------------------- outputs

export async function writeReport(root: string, date: string, built: BuiltReport): Promise<{ markdown: string; html: string }> {
  const dir = path.join(root, "runs", date);
  const files = { markdown: path.join(dir, "morning-report.md"), html: path.join(dir, "morning-report.html") };
  await mkdir(dir, { recursive: true });
  await writeFile(files.markdown, built.markdown);
  await writeFile(files.html, built.html);
  return files;
}

/** The headline and the "Needs you" list: what fits in a chat message. */
export function discordSummary(doc: ReportDocument): string {
  const needs = doc.sections.find((section) => section.title === "Needs you");
  const lines = (needs?.blocks ?? []).flatMap((block) => {
    if (block.kind === "p") return [block.cell.text];
    if (block.kind !== "list") return [];
    return block.items.map((item) => `- ${item.cell.text}${item.cell.href === undefined ? "" : ` <${item.cell.href}>`}`);
  });
  const text = [`**${doc.headline}**`, "", "Needs you:", ...lines].join("\n");
  return text.length > DISCORD_LIMIT ? `${text.slice(0, DISCORD_LIMIT - 1)}…` : text;
}

/** Posts to a Discord webhook. The error never carries the URL: it is a secret. */
export async function postToDiscord(url: string, content: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!url.startsWith("https://")) throw new Error("the Discord webhook URL must start with https://");
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!response.ok) throw new Error(`Discord answered HTTP ${response.status}`);
}

export interface ReportDeps {
  root: string;
  env: NodeJS.ProcessEnv;
  print: (line: string) => void;
  now?: () => Date;
  fetch?: typeof fetch;
  /** SonarQube, asked which merge closed each issue; defaults to the real one. */
  sonar?: ReportSonar;
  /** Runs `gh` for the merge commits; defaults to the real one. */
  run?: Runner;
}

/** The input plus what SonarQube and GitHub say about the merges; a read that fails is a warning and an `unknown`. */
async function withFacts(loaded: LoadedInput, deps: ReportDeps): Promise<LoadedInput> {
  const sonar = deps.sonar ?? new SonarClient({ token: deps.env["SONAR_TOKEN"] ?? "" });
  const { facts, warnings } = await collectSonarFacts(loaded.input, { sonar, ...(deps.run === undefined ? {} : { run: deps.run }) });
  return { input: { ...loaded.input, facts }, warnings: [...loaded.warnings, ...warnings] };
}

async function notifyDiscord(args: ReportArgs, built: BuiltReport, deps: ReportDeps): Promise<void> {
  if (args.discordWebhookEnv === undefined) return;
  const url = deps.env[args.discordWebhookEnv]?.trim();
  if (!url) {
    deps.print(`warning: ${args.discordWebhookEnv} is not set; nothing sent to Discord`);
    return;
  }
  try {
    await postToDiscord(url, discordSummary(built.document), deps.fetch);
    deps.print("sent the headline and the needs-you list to Discord");
  } catch (error) {
    deps.print(`warning: Discord post failed: ${describeError(error)}`);
  }
}

/** `npm run report`: reads the night's ledger and checkpoints, writes the two files, optionally pings Discord. */
export async function reportCommand(argv: readonly string[], deps: ReportDeps): Promise<void> {
  const args = parseReportArgs(argv);
  const now = (deps.now ?? (() => new Date()))();
  const date = args.date ?? localDate(now);
  const { input, warnings } = await withFacts(
    await loadReportInput({ root: deps.root, date, configFile: args.config, offsetMinutes: -now.getTimezoneOffset() }),
    deps,
  );
  for (const warning of warnings) deps.print(`warning: ${warning}`);
  const built = buildReport(input);
  const files = await writeReport(deps.root, date, built);
  deps.print(built.document.headline);
  deps.print(`wrote ${files.markdown}`);
  deps.print(`wrote ${files.html}`);
  await notifyDiscord(args, built, deps);
}
