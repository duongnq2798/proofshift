// `npm run plug-test -- --config proofshift.yml --target <name> --issues 3 [--at <STATE>] [--seed N]`
//
// Starts the crew, pulls the plug (SIGKILL to its whole process group) when an issue enters a chosen state,
// restarts the same command, and checks that the crew resumed without redoing any work.
// `--fixture` runs the crew against a throwaway local repo with fake Sonar, GitHub and Tirion.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, type TargetConfig } from "../src/config.js";
import { formatLocalIso, localDate } from "../src/crew-log.js";
import { defaultRunner, type Runner } from "../src/git.js";
import { parsePlugArgs, planKill, PLUG_USAGE, type PlugArgs } from "../src/plug-args.js";
import { createFixture, FakeGitHub, FIXTURE_REPO_SLUG, FIXTURE_TARGET } from "../src/plug-fixture.js";
import { takeSnapshot, type ProbeOptions } from "../src/plug-probe.js";
import { renderReport } from "../src/plug-report.js";
import { judge, parseLedgerText, terminalKeys, verdictRows, type KillState } from "../src/plug-verdict.js";
import { DEFAULT_STATE_DIR } from "../src/tirion.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RESTART_LIMIT_MS = 45 * 60_000;
const KILL_POLL_MS = 20;
const FINISH_POLL_MS = 250;
const EXIT_GRACE_MS = 30_000;
const TERM_GRACE_MS = 60_000;

/** Everything that differs between a real target and the fixture. */
interface Harness {
  target: string;
  fixture: boolean;
  cwd: string;
  file: string;
  args: string[];
  /** The crew command as the report shows it. */
  commandText: string;
  logDir: string;
  probe: ProbeOptions;
  cleanup(passed: boolean): Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const say = (line: string): void => console.log(`[plug-test ${formatLocalIso(new Date()).slice(11, 19)}] ${line}`);

// ---------------------------------------------------------------- harness

function crewFlags(config: string, target: string, issues: number): string[] {
  return ["--config", config, "--target", target, "--max-issues", String(issues)];
}

function chooseTarget(targets: readonly TargetConfig[], name: string | undefined): TargetConfig {
  const found = name === undefined && targets.length === 1 ? targets[0] : targets.find((target) => target.name === name);
  if (found === undefined) {
    throw new Error(`pass --target <name>; the config has: ${targets.map((target) => target.name).join(", ")}`);
  }
  return found;
}

async function realHarness(args: PlugArgs): Promise<Harness> {
  const target = chooseTarget((await loadConfig(args.config)).targets, args.target);
  const flags = crewFlags(args.config, target.name, args.issues);
  return {
    target: target.name,
    fixture: false,
    cwd: process.cwd(),
    file: "npm",
    args: ["run", "crew", "--", ...flags],
    commandText: `npm run crew -- ${flags.join(" ")}`,
    logDir: path.join(process.cwd(), DEFAULT_STATE_DIR, "plug-test"),
    probe: {
      repoDir: path.resolve(target.workdir ?? path.join(DEFAULT_STATE_DIR, "repos", target.name)),
      repoSlug: target.repo,
      run: defaultRunner,
    },
    cleanup: () => Promise.resolve(),
  };
}

async function fixtureHarness(args: PlugArgs): Promise<Harness> {
  const dir = await mkdtemp(path.join(tmpdir(), "proofshift-plug-"));
  const paths = await createFixture({ dir, issues: args.issues });
  const github = new FakeGitHub(paths.githubFile, paths.originDir);
  const run: Runner = (file, runArgs, options) => (file === "gh" ? github.run(file, runArgs, options) : defaultRunner(file, runArgs, options));
  const script = path.join(REPO_ROOT, "scripts", "fixture-crew.ts");
  const flags = crewFlags("proofshift.yml", FIXTURE_TARGET, args.issues);
  return {
    target: FIXTURE_TARGET,
    fixture: true,
    cwd: dir,
    file: path.join(REPO_ROOT, "node_modules", ".bin", "tsx"),
    args: [script, ...flags],
    commandText: `tsx scripts/fixture-crew.ts ${flags.join(" ")}   (cwd: ${dir})`,
    logDir: path.join(dir, "logs"),
    probe: { repoDir: paths.repoDir, repoSlug: FIXTURE_REPO_SLUG, run },
    cleanup: async (passed) => {
      if (passed && !args.keep) await rm(dir, { recursive: true, force: true });
      else say(`fixture kept in ${dir}`);
    },
  };
}

// ------------------------------------------------------------------ crew

/** The crew command as a child in its own process group, so one signal reaches `npm`, `tsx`, node and Tirion alike. */
class CrewProcess {
  private child: ChildProcess | undefined;
  private done: Promise<void> = Promise.resolve();
  exited = false;
  exitInfo = "";

  constructor(private readonly harness: Harness) {}

  async start(logFile: string): Promise<void> {
    await mkdir(path.dirname(logFile), { recursive: true });
    const log = await open(logFile, "a");
    try {
      const child = spawn(this.harness.file, this.harness.args, {
        cwd: this.harness.cwd,
        env: process.env,
        detached: true,
        stdio: ["ignore", log.fd, log.fd],
      });
      this.exited = false;
      this.done = new Promise<void>((resolve) => {
        child.once("error", (error) => {
          this.exited = true;
          this.exitInfo = error.message;
          resolve();
        });
        child.once("exit", (code, signal) => {
          this.exited = true;
          this.exitInfo = signal === null ? `exit ${code}` : `signal ${signal}`;
          resolve();
        });
      });
      this.child = child;
    } finally {
      await log.close();
    }
  }

  signalGroup(signal: NodeJS.Signals): void {
    const pid = this.child?.pid;
    if (pid === undefined || this.exited) return;
    try {
      process.kill(-pid, signal);
    } catch {
      // the group is already gone
    }
  }

  /** True when the process ended within `ms`. */
  async waitExit(ms: number): Promise<boolean> {
    await Promise.race([this.done, sleep(ms)]);
    return this.exited;
  }
}

// ---------------------------------------------------------------- ledger

class LedgerTail {
  private offset = 0;

  constructor(private readonly file: string) {}

  /** Remembers where the ledger ends now; later reads only show what this run wrote. */
  async mark(): Promise<void> {
    this.offset = (await this.bytes()).length;
  }

  async text(): Promise<string> {
    return (await this.bytes()).subarray(this.offset).toString("utf8");
  }

  private async bytes(): Promise<Buffer> {
    try {
      return await readFile(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return Buffer.alloc(0);
      throw error;
    }
  }
}

// ------------------------------------------------------------------ run

/** Waits for an issue to enter `state` in the ledger, then kills the crew's process group at once. */
async function killWhenEntering(crew: CrewProcess, ledger: LedgerTail, state: KillState): Promise<{ key: string; killedAt: Date }> {
  const deadline = Date.now() + RESTART_LIMIT_MS;
  while (Date.now() < deadline) {
    const entered = parseLedgerText(await ledger.text()).events.find(
      (event) => event.kind === "transition" && event.to === state && event.key !== undefined,
    );
    if (entered?.key !== undefined) {
      const killedAt = new Date();
      crew.signalGroup("SIGKILL");
      await crew.waitExit(10_000);
      return { key: entered.key, killedAt };
    }
    if (crew.exited) throw new Error(`the crew ended (${crew.exitInfo}) before any issue entered ${state}`);
    await sleep(KILL_POLL_MS);
  }
  crew.signalGroup("SIGKILL");
  throw new Error(`no issue entered ${state} within ${RESTART_LIMIT_MS / 60_000} minutes`);
}

/** Stops the crew politely; the second signal and the last resort leave no process behind. */
async function stopCrew(crew: CrewProcess): Promise<void> {
  if (await crew.waitExit(EXIT_GRACE_MS)) return;
  crew.signalGroup("SIGTERM");
  if (await crew.waitExit(TERM_GRACE_MS)) return;
  crew.signalGroup("SIGKILL");
  await crew.waitExit(10_000);
}

/** Waits until `issues` issues are MERGED or REFUSED, the crew ends, or the time is up. Returns true on timeout. */
async function waitForFinish(crew: CrewProcess, ledger: LedgerTail, issues: number): Promise<boolean> {
  const deadline = Date.now() + RESTART_LIMIT_MS;
  while (Date.now() < deadline) {
    if (terminalKeys(parseLedgerText(await ledger.text()).events).length >= issues) {
      await stopCrew(crew);
      return false;
    }
    if (crew.exited) return false;
    await sleep(FINISH_POLL_MS);
  }
  crew.signalGroup("SIGKILL");
  await crew.waitExit(10_000);
  return true;
}

/** A real run reports under `runs/<date>/`; a fixture run (fakes) goes to `docs/evidence/`, because `runs/` is for real runs. */
function reportFile(startedAt: Date, fixture: boolean): string {
  const stamp = formatLocalIso(startedAt).slice(11, 19).replaceAll(":", "");
  const date = localDate(startedAt);
  if (fixture) return path.join(process.cwd(), "docs", "evidence", `plug-test-fixture-${date}-${stamp}.md`);
  return path.join(process.cwd(), "runs", date, `plug-test-${stamp}.md`);
}

async function writeReport(startedAt: Date, markdown: string, fixture: boolean): Promise<string> {
  const file = reportFile(startedAt, fixture);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, markdown);
  return file;
}

async function runPlugTest(args: PlugArgs): Promise<boolean> {
  const harness = args.fixture ? await fixtureHarness(args) : await realHarness(args);
  const plan = planKill(args, () => Math.floor(Math.random() * 2 ** 31));
  const startedAt = new Date();
  const ledger = new LedgerTail(path.join(harness.cwd, "runs", localDate(startedAt), "ledger.jsonl"));
  await ledger.mark();
  const crew = new CrewProcess(harness);
  process.once("SIGINT", () => {
    crew.signalGroup("SIGKILL");
    process.exit(130);
  });
  if (args.fixture) say("fixture mode: fake Sonar, fake GitHub, fake Tirion, throwaway git repo");
  say(`kill when an issue enters ${plan.at} (seed ${plan.seed}${plan.seedGenerated ? ", random" : ""})`);
  say(`start: ${harness.commandText}`);
  await crew.start(path.join(harness.logDir, "crew-1.log"));
  const { key, killedAt } = await killWhenEntering(crew, ledger, plan.at);
  say(`${key} entered ${plan.at}: SIGKILL sent to the whole process group`);
  const preKillLedger = await ledger.text();
  const killSnapshot = await takeSnapshot(harness.probe);
  const restartedAt = new Date();
  say("restart: same command");
  await crew.start(path.join(harness.logDir, "crew-2.log"));
  const timedOut = await waitForFinish(crew, ledger, args.issues);
  const finishedAt = new Date();
  const finalSnapshot = await takeSnapshot(harness.probe);
  const verdict = judge({
    issues: args.issues,
    flightKey: key,
    preKillLedger,
    finalLedger: await ledger.text(),
    finalSnapshot,
  });
  const report = renderReport({
    fixture: harness.fixture,
    target: harness.target,
    issues: args.issues,
    at: plan.at,
    seed: plan.seed,
    seedGiven: !plan.seedGenerated,
    flightKey: key,
    command: harness.commandText,
    startedAt,
    killedAt,
    restartedAt,
    finishedAt,
    timedOut,
    killSnapshot,
    finalSnapshot,
    verdict,
  });
  const file = await writeReport(startedAt, report, harness.fixture);
  const logsKept = !(harness.fixture && verdict.pass && !args.keep);
  const lines = ["", ...verdictRows(verdict), "", verdict.pass ? "PASS" : "FAIL", `report: ${file}`];
  console.log([...lines, ...(logsKept ? [`crew logs: ${harness.logDir}`] : [])].join("\n"));
  await harness.cleanup(verdict.pass);
  return verdict.pass;
}

try {
  const args = parsePlugArgs(process.argv.slice(2));
  process.exitCode = (await runPlugTest(args)) ? 0 : 1;
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}\n${PLUG_USAGE}`);
  process.exitCode = 2;
}
