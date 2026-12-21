// `npm run report -- [--date YYYY-MM-DD] [--discord-webhook-env NAME] [--config proofshift.yml]`
//
// Builds runs/<date>/morning-report.md and .html from the night's ledger, the checkpoints and the Sonar measures.
import { existsSync } from "node:fs";
import { applyConnectAttemptTimeout } from "../src/net.js";
import { REPORT_USAGE, reportCommand } from "../src/report.js";

try {
  if (existsSync(".env")) process.loadEnvFile(".env");
  applyConnectAttemptTimeout(process.env);
  await reportCommand(process.argv.slice(2), { root: process.cwd(), env: process.env, print: (line) => console.log(line) });
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}\n${REPORT_USAGE}`);
  process.exitCode = 1;
}
