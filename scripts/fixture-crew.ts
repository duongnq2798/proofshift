// The crew for `npm run plug-test -- --fixture`: the real crew, wired to the fixture's fakes.
// Run it with the fixture directory as the working directory.
import { crewCommand } from "../src/cli.js";
import { loadFixtureOverrides } from "../src/plug-fixture.js";

try {
  await crewCommand(process.argv.slice(2), await loadFixtureOverrides(process.cwd()));
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
