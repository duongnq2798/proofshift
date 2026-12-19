// `npm run report:sample`: builds docs/sample-morning-report.md and .html from the fixture ledger of the tests.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildReport } from "../src/report.js";
import { reportFixture } from "../test/fixtures/report-fixture.js";

const BANNER =
  "Sample built from test data (test/fixtures/report-fixture.ts), not from a real night. Every issue, number and link in it is made up.";

const built = buildReport({ ...reportFixture(), banner: BANNER });
const dir = path.resolve(import.meta.dirname, "..", "docs");
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, "sample-morning-report.md"), built.markdown);
await writeFile(path.join(dir, "sample-morning-report.html"), built.html);
console.log("wrote docs/sample-morning-report.md and docs/sample-morning-report.html");
