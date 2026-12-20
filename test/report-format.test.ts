import { describe, expect, it } from "vitest";
import { ReportLinks } from "../src/report-format.js";
import type { ReportTarget } from "../src/report-types.js";

const target = { name: "t", repo: "o/r", sonarProject: "proj" } as unknown as ReportTarget;

describe("ReportLinks", () => {
  it("strips trailing slashes from the SonarQube URL", () => {
    const links = new ReportLinks([target], "https://sonar.example.com///");
    expect(links.sonarIssue("t", "K1")).toBe("https://sonar.example.com/project/issues?id=proj&issues=K1&open=K1");
  });

  it("keeps a URL without trailing slashes and handles only slashes", () => {
    expect(new ReportLinks([target], "https://s.io").sonarIssue("t", "K")).toContain("https://s.io/project");
    expect(new ReportLinks([target], "///").sonarIssue("t", "K")).toBe("/project/issues?id=proj&issues=K&open=K");
  });

  it("links PRs and falls back to the issue", () => {
    const links = new ReportLinks([target], "https://s.io/");
    expect(links.forIssue("t", 5, "K")).toBe("https://github.com/o/r/pull/5");
    expect(links.forIssue("t", undefined, "K")).toContain("https://s.io/project/issues");
    expect(links.forIssue("x", 5, "K")).toBeUndefined();
  });
});
