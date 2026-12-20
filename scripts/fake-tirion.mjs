// A stand-in for the `tirion` CLI, used only by `npm run plug-test -- --fixture`.
// It reads the task from stdin, waits (so a kill can land in the middle of the fix), then adds a compare
// function to the `sort()` call named in the task and writes a result file in Tirion's result-json shape.
// If the process that started it disappears (the crew was killed), it exits: no orphan edits the worktree.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

if (process.argv.includes("--version")) {
  console.log("fake-tirion 0.0.0");
  process.exit(0);
}

const delayMs = Number(process.env.PS_FAKE_TIRION_DELAY_MS ?? "4000");
const WATCH_MS = 100;

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const parent = process.ppid;
setInterval(() => {
  if (process.ppid !== parent) process.exit(137);
}, WATCH_MS);

const task = readFileSync(0, "utf8");
const worktree = option("cd") ?? process.cwd();
const resultFile = option("result-file");
const location = /^Location: (\S+?)(?::\d+)?$/m.exec(task)?.[1];

function fix(file) {
  const target = path.join(worktree, file);
  const source = readFileSync(target, "utf8");
  writeFileSync(target, source.replace(".sort()", ".sort((a, b) => a - b)"));
}

function writeResult() {
  if (resultFile === undefined) return;
  const answer = { changed_files: [location], summary: `fake Tirion: added a compare function in ${location}`, behavior_risk: "none" };
  const result = {
    final_text: `Done.\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``,
    outcome: { status: "completed" },
    session_id: "sess_fake",
    exit_classification: "ok",
    usage: { session: { estimated_usd_micros: 0 } },
  };
  mkdirSync(path.dirname(resultFile), { recursive: true });
  writeFileSync(resultFile, JSON.stringify(result));
}

setTimeout(() => {
  if (location === undefined) {
    console.error("fake Tirion: no Location line in the task");
    process.exit(1);
  }
  fix(location);
  writeResult();
  process.exit(0);
}, delayMs);
