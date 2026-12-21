import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ISSUE_TYPES } from "../src/config.js";
import { parseFilePath, REPORT_METRICS, SonarClient, SonarError, type SonarClientOptions } from "../src/sonar.js";

const FIXTURES = path.resolve(import.meta.dirname, "fixtures/sonar");
const PROJECT = "duongnq2798_timber-nightshift-target";
const ALL_TYPES = [...ISSUE_TYPES];

function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES, name), "utf8");
}

function json(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "application/json" } });
}

interface Call {
  url: URL;
  headers: Headers;
}

type Handler = (url: URL, callIndex: number) => Response;

function fakeFetch(handler: Handler): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const impl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    calls.push({ url, headers: new Headers(init?.headers) });
    return Promise.resolve(handler(url, calls.length - 1));
  };
  return { fetch: impl as typeof fetch, calls };
}

function makeClient(handler: Handler, extra: SonarClientOptions = {}) {
  const { fetch, calls } = fakeFetch(handler);
  const sleeps: number[] = [];
  const sleep = (ms: number): Promise<void> => {
    sleeps.push(ms);
    return Promise.resolve();
  };
  return { client: new SonarClient({ fetch, sleep, ...extra }), calls, sleeps };
}

function issuesHandler(url: URL): Response {
  return json(fixture(url.searchParams.get("p") === "2" ? "issues-page2.json" : "issues-page1.json"));
}

describe("searchIssues", () => {
  it("follows pagination and joins both pages", async () => {
    const { client, calls } = makeClient(issuesHandler);
    const issues = await client.searchIssues(PROJECT, { types: ALL_TYPES, maxSeverity: "BLOCKER" });
    expect(calls.map((c) => c.url.searchParams.get("p"))).toEqual(["1", "2"]);
    expect(calls[0]!.url.searchParams.get("ps")).toBe("500");
    expect(calls[0]!.url.searchParams.get("componentKeys")).toBe(PROJECT);
    expect(issues).toHaveLength(69);
    expect(new Set(issues.map((i) => i.key)).size).toBe(69);
  });

  it("asks for the issues of one pull request when `pullRequest` is set", async () => {
    const { client, calls } = makeClient(issuesHandler);
    await client.searchIssues(PROJECT, { types: ALL_TYPES, maxSeverity: "BLOCKER", pullRequest: 7 });
    expect(calls.every((c) => c.url.searchParams.get("pullRequest") === "7")).toBe(true);
    const plain = makeClient(issuesHandler);
    await plain.client.searchIssues(PROJECT, { types: ALL_TYPES, maxSeverity: "BLOCKER" });
    expect(plain.calls[0]!.url.searchParams.has("pullRequest")).toBe(false);
  });

  it("stops after one page when the first page holds everything", async () => {
    const single = JSON.stringify({
      paging: { pageIndex: 1, pageSize: 500, total: 0 },
      issues: [],
    });
    const { client, calls } = makeClient(() => json(single));
    expect(await client.searchIssues(PROJECT, { types: ALL_TYPES, maxSeverity: "BLOCKER" })).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("filters by type", async () => {
    const { client } = makeClient(issuesHandler);
    const bugs = await client.searchIssues(PROJECT, { types: ["BUG"], maxSeverity: "BLOCKER" });
    expect(bugs).toHaveLength(13);
    expect(bugs.every((i) => i.type === "BUG")).toBe(true);
  });

  it("filters by max severity", async () => {
    const { client, calls } = makeClient(issuesHandler);
    const issues = await client.searchIssues(PROJECT, { types: ALL_TYPES, maxSeverity: "MAJOR" });
    expect(issues).toHaveLength(57);
    expect(issues.some((i) => i.severity === "CRITICAL")).toBe(false);
    expect(calls[0]!.url.searchParams.get("severities")).toBe("INFO,MINOR,MAJOR");
  });

  it("filters by status", async () => {
    const { client, calls } = makeClient(issuesHandler);
    const issues = await client.searchIssues(PROJECT, {
      types: ALL_TYPES,
      maxSeverity: "BLOCKER",
      statuses: ["CONFIRMED"],
    });
    expect(issues).toEqual([]);
    expect(calls[0]!.url.searchParams.get("statuses")).toBe("CONFIRMED");
  });

  it("parses typed fields and filePath", async () => {
    const { client } = makeClient(issuesHandler);
    const issues = await client.searchIssues(PROJECT, { types: ALL_TYPES, maxSeverity: "BLOCKER" });
    expect(issues[0]).toEqual({
      key: "AaKNU-dxJ7EgO8WESueq",
      rule: "typescript:S2871",
      severity: "CRITICAL",
      type: "BUG",
      component: `${PROJECT}:orchestrator/src/escalation.ts`,
      filePath: "orchestrator/src/escalation.ts",
      line: 139,
      message: 'Provide a compare function that depends on "String.localeCompare", to reliably sort elements alphabetically.',
      status: "OPEN",
    });
    expect(issues.every((i) => !i.filePath.startsWith(PROJECT))).toBe(true);
  });
});

describe("parseFilePath", () => {
  it("strips the project prefix and tolerates a missing one", () => {
    expect(parseFilePath("proj:src/a.ts")).toBe("src/a.ts");
    expect(parseFilePath("proj:dir/with:colon.ts")).toBe("dir/with:colon.ts");
    expect(parseFilePath("src/a.ts")).toBe("src/a.ts");
  });
});

describe("getMeasures", () => {
  it("returns metric values by key", async () => {
    const { client, calls } = makeClient(() => json(fixture("measures.json")));
    const measures = await client.getMeasures(PROJECT, ["ncloc", "bugs"]);
    expect(calls[0]!.url.searchParams.get("metricKeys")).toBe("ncloc,bugs");
    expect(measures["ncloc"]).toBe("68924");
    expect(measures["bugs"]).toBe("13");
    expect(measures["code_smells"]).toBe("39");
    expect(measures["sqale_rating"]).toBe("1.0");
  });
});

describe("getMeasures scope", () => {
  it("asks for one file, in a pull request or on a branch", async () => {
    const { client, calls } = makeClient(() => json(fixture("measures.json")));
    await client.getMeasures(`${PROJECT}:src/a.ts`, ["cognitive_complexity"], { pullRequest: 7 });
    await client.getMeasures(`${PROJECT}:src/a.ts`, ["cognitive_complexity"], { branch: "main" });
    await client.getMeasures(PROJECT, ["ncloc"]);
    expect(calls[0]!.url.searchParams.get("component")).toBe(`${PROJECT}:src/a.ts`);
    expect(calls[0]!.url.searchParams.get("pullRequest")).toBe("7");
    expect(calls[0]!.url.searchParams.has("branch")).toBe(false);
    expect(calls[1]!.url.searchParams.get("branch")).toBe("main");
    expect(calls[2]!.url.searchParams.has("pullRequest")).toBe(false);
  });

  it("lists the metrics the morning report compares", () => {
    expect(REPORT_METRICS).toEqual([
      "ncloc",
      "bugs",
      "vulnerabilities",
      "code_smells",
      "cognitive_complexity",
      "sqale_rating",
      "reliability_rating",
      "security_rating",
    ]);
  });
});

describe("getPullRequestGate", () => {
  it.each([
    ["pr-gate.json", "OK", 4],
    ["pr-gate-error.json", "ERROR", 4],
    ["pr-gate-none.json", "NONE", 0],
  ])("reads %s as %s", async (file, status, conditions) => {
    const { client, calls } = makeClient(() => json(fixture(file)));
    const gate = await client.getPullRequestGate(PROJECT, 1);
    expect(gate.status).toBe(status);
    expect(gate.conditions).toHaveLength(conditions);
    expect(calls[0]!.url.searchParams.get("projectKey")).toBe(PROJECT);
    expect(calls[0]!.url.searchParams.get("pullRequest")).toBe("1");
  });

  it("exposes the failed condition", async () => {
    const { client } = makeClient(() => json(fixture("pr-gate-error.json")));
    const gate = await client.getPullRequestGate(PROJECT, 1);
    const failed = gate.conditions.filter((c) => c.status === "ERROR");
    expect(failed.map((c) => c.metricKey)).toEqual(["new_reliability_rating"]);
  });

  it("maps unknown gate statuses to NONE", async () => {
    const body = JSON.stringify({ projectStatus: { status: "WARN" } });
    const { client } = makeClient(() => json(body));
    expect(await client.getPullRequestGate(PROJECT, 1)).toEqual({ status: "NONE", conditions: [] });
  });
});

describe("getPullRequestAnalysis", () => {
  it("returns gate status, commit sha and analysis date", async () => {
    const { client, calls } = makeClient(() => json(fixture("pr-list.json")));
    expect(await client.getPullRequestAnalysis(PROJECT, 1)).toEqual({
      gateStatus: "OK",
      commitSha: "6e60b9ec784c024806ed014fe029e095b413f146",
      analysisDate: "2026-12-19T08:04:58+0000",
    });
    expect(calls[0]!.url.searchParams.get("project")).toBe(PROJECT);
  });

  it("returns undefined for a pull request that is not analysed", async () => {
    const { client } = makeClient(() => json(fixture("pr-list.json")));
    expect(await client.getPullRequestAnalysis(PROJECT, 99)).toBeUndefined();
  });
});

describe("showRule", () => {
  it("returns key, name and an empty description when none is provided", async () => {
    const { client, calls } = makeClient(() => json(fixture("rule-S2871.json")));
    const rule = await client.showRule("typescript:S2871", "duongnq2798");
    expect(rule.key).toBe("typescript:S2871");
    expect(rule.name).toContain("should use a compare function");
    expect(rule.htmlDesc).toBe("");
    expect(calls[0]!.url.searchParams.get("organization")).toBe("duongnq2798");
  });

  it("trims long descriptions to 4000 characters", async () => {
    const body = JSON.stringify({ rule: { key: "k", name: "n", htmlDesc: "x".repeat(5000) } });
    const { client } = makeClient(() => json(body));
    expect((await client.showRule("k", "o")).htmlDesc).toHaveLength(4000);
  });

  it("falls back to description sections", async () => {
    const body = JSON.stringify({
      rule: { key: "k", name: "n", descriptionSections: [{ content: "<p>a</p>" }, { content: "<p>b</p>" }] },
    });
    const { client } = makeClient(() => json(body));
    expect((await client.showRule("k", "o")).htmlDesc).toBe("<p>a</p>\n<p>b</p>");
  });
});

describe("retries and errors", () => {
  it("retries a 429 with backoff and then succeeds", async () => {
    const { client, calls, sleeps } = makeClient((_url, i) =>
      i === 0 ? json("{}", 429) : json(fixture("pr-gate.json")),
    );
    expect((await client.getPullRequestGate(PROJECT, 1)).status).toBe("OK");
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([500]);
  });

  it("gives up after 4 retries on persistent 500 with exponential backoff", async () => {
    const { client, calls, sleeps } = makeClient(() => json("{}", 500));
    const error = await client.getMeasures(PROJECT, ["ncloc"]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SonarError);
    expect((error as SonarError).httpStatus).toBe(500);
    expect(calls).toHaveLength(5);
    expect(sleeps).toEqual([500, 1000, 2000, 4000]);
  });

  it.each([502, 503, 504])("retries an HTTP %i three times, after 2 s, 5 s and 10 s, then gives up", async (status) => {
    const { client, calls, sleeps } = makeClient(() => json("{}", status));
    const error = await client.getMeasures(PROJECT, ["ncloc"]).catch((e: unknown) => e);
    expect((error as SonarError).httpStatus).toBe(status);
    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([2000, 5000, 10_000]);
  });

  it("passes after one retry when the first call fails with `fetch failed`, and logs the retry once", async () => {
    const retries: string[] = [];
    const { client, calls, sleeps } = makeClient(
      (_url, i) => {
        if (i === 0) throw new TypeError("fetch failed", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
        return json(fixture("pr-gate.json"));
      },
      { onRetry: (message) => void retries.push(message) },
    );
    expect((await client.getPullRequestGate(PROJECT, 1)).status).toBe("OK");
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([2000]);
    expect(retries).toEqual(["retrying SonarQube request in 2s after: fetch failed (ECONNRESET: read ECONNRESET) (retry 1 of 3)"]);
  });

  it.each(["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"])("retries a network error whose code is %s, and gives up after 3 retries", async (code) => {
    const { client, calls, sleeps } = makeClient(() => {
      throw Object.assign(new Error("socket trouble"), { code });
    });
    await expect(client.getMeasures(PROJECT, ["ncloc"])).rejects.toThrow("socket trouble");
    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([2000, 5000, 10_000]);
  });

  it("does not retry an error that is not a network error", async () => {
    const { client, calls, sleeps } = makeClient(() => {
      throw new TypeError("Invalid URL");
    });
    await expect(client.getMeasures(PROJECT, ["ncloc"])).rejects.toThrow("Invalid URL");
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("does not retry other 4xx errors", async () => {
    const { client, calls, sleeps } = makeClient(() => json("{}", 404));
    await expect(client.getMeasures(PROJECT, ["ncloc"])).rejects.toThrow(/HTTP 404/);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it.each([401, 403])("gives a SONAR_TOKEN hint on %i", async (status) => {
    const { client, calls } = makeClient(() => json("{}", status));
    await expect(client.getMeasures(PROJECT, ["ncloc"])).rejects.toThrow(/SONAR_TOKEN/);
    expect(calls).toHaveLength(1);
  });
});

describe("authentication", () => {
  it("sends the bearer token only when one is set", async () => {
    const body = fixture("pr-gate.json");
    const anonymous = makeClient(() => json(body));
    await anonymous.client.getPullRequestGate(PROJECT, 1);
    expect(anonymous.calls[0]!.headers.has("authorization")).toBe(false);

    const empty = makeClient(() => json(body), { token: "" });
    await empty.client.getPullRequestGate(PROJECT, 1);
    expect(empty.calls[0]!.headers.has("authorization")).toBe(false);

    const authed = makeClient(() => json(body), { token: "abc123" });
    await authed.client.getPullRequestGate(PROJECT, 1);
    expect(authed.calls[0]!.headers.get("authorization")).toBe("Bearer abc123");
  });

  it("honours a custom base URL", async () => {
    const { client, calls } = makeClient(() => json(fixture("pr-gate.json")), {
      baseUrl: "https://sonar.example.test/",
    });
    await client.getPullRequestGate(PROJECT, 1);
    expect(calls[0]!.url.origin).toBe("https://sonar.example.test");
    expect(calls[0]!.url.pathname).toBe("/api/qualitygates/project_status");
  });
});

describe("getIssueClosure", () => {
  const issue = (extra: object): string =>
    JSON.stringify({ paging: { pageIndex: 1, pageSize: 100, total: 1 }, issues: [{ key: "AaK1", status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-20T22:52:31+0000", ...extra }] });

  it("asks for the issue by key, whatever its status, and returns status, resolution and closeDate", async () => {
    const { client, calls } = makeClient(() => json(issue({})));
    expect(await client.getIssueClosure("AaK1")).toEqual({ status: "CLOSED", resolution: "FIXED", closeDate: "2026-12-20T22:52:31+0000" });
    expect(calls[0]!.url.pathname).toBe("/api/issues/search");
    expect(calls[0]!.url.searchParams.get("issues")).toBe("AaK1");
  });

  it("returns an open issue without a closeDate, and undefined when SonarQube does not list the issue", async () => {
    const open = makeClient(() => json(issue({ status: "OPEN", resolution: undefined, closeDate: undefined })));
    expect(await open.client.getIssueClosure("AaK1")).toEqual({ status: "OPEN", resolution: undefined, closeDate: undefined });
    const none = makeClient(() => json(JSON.stringify({ issues: [] })));
    expect(await none.client.getIssueClosure("AaK1")).toBeUndefined();
  });
});

describe("listAnalyses", () => {
  it("follows the pages and returns the date and revision of every analysis", async () => {
    const page = (index: number, analyses: object[]): Response =>
      json(JSON.stringify({ paging: { pageIndex: index, pageSize: 2, total: 3 }, analyses }));
    const { client, calls } = makeClient((url) =>
      url.searchParams.get("p") === "2"
        ? page(2, [{ date: "2026-12-20T04:00:00+0000" }])
        : page(1, [{ date: "2026-12-20T06:00:00+0000", revision: "aaa" }, { date: "2026-12-20T05:00:00+0000", revision: "bbb" }]),
    );
    expect(await client.listAnalyses(PROJECT)).toEqual([
      { date: "2026-12-20T06:00:00+0000", revision: "aaa" },
      { date: "2026-12-20T05:00:00+0000", revision: "bbb" },
      { date: "2026-12-20T04:00:00+0000", revision: undefined },
    ]);
    expect(calls.map((call) => call.url.searchParams.get("p"))).toEqual(["1", "2"]);
    expect(calls[0]!.url.searchParams.get("project")).toBe(PROJECT);
  });
});

describe("getLatestAnalysisRevision", () => {
  // The shape of `api/project_analyses/search`, written by hand: the revision is the commit that was analysed.
  const REVISION = "63a341fc0ab9c6c6a3d5e4a1c9a1f2c0e7b8d9a1";
  const analyses = JSON.stringify({
    paging: { pageIndex: 1, pageSize: 1, total: 17 },
    analyses: [{ key: "AaKN", date: "2026-12-20T05:30:00+0000", projectVersion: "1.0", revision: REVISION, events: [] }],
  });

  it("asks for the newest analysis only, and returns its revision", async () => {
    const { client, calls } = makeClient(() => json(analyses));
    expect(await client.getLatestAnalysisRevision(PROJECT)).toBe(REVISION);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.pathname).toBe("/api/project_analyses/search");
    expect(calls[0]!.url.searchParams.get("project")).toBe(PROJECT);
    expect(calls[0]!.url.searchParams.get("ps")).toBe("1");
  });

  it("returns undefined when the project has no analysis, or the analysis carries no revision", async () => {
    const none = makeClient(() => json(JSON.stringify({ paging: { pageIndex: 1, pageSize: 1, total: 0 }, analyses: [] })));
    expect(await none.client.getLatestAnalysisRevision(PROJECT)).toBeUndefined();
    const bare = makeClient(() => json(JSON.stringify({ analyses: [{ key: "AaKN" }] })));
    expect(await bare.client.getLatestAnalysisRevision(PROJECT)).toBeUndefined();
  });
});

describe("getGateHistory", () => {
  it("asks for alert_status on the branch and follows the pages", async () => {
    const page = (index: number, history: object[]): Response =>
      json(JSON.stringify({ paging: { pageIndex: index, pageSize: 2, total: 3 }, measures: [{ metric: "alert_status", history }] }));
    const { client, calls } = makeClient((url) =>
      url.searchParams.get("p") === "2"
        ? page(2, [{ date: "2026-12-21T03:33:59+0000", value: "ERROR" }])
        : page(1, [{ date: "2026-12-20T05:00:00+0000", value: "OK" }, { date: "2026-12-20T06:00:00+0000" }]),
    );
    expect(await client.getGateHistory(PROJECT, "main")).toEqual([
      { date: "2026-12-20T05:00:00+0000", value: "OK" },
      { date: "2026-12-21T03:33:59+0000", value: "ERROR" },
    ]);
    const first = calls[0]!.url;
    expect(first.pathname).toBe("/api/measures/search_history");
    expect([first.searchParams.get("component"), first.searchParams.get("metrics"), first.searchParams.get("branch"), first.searchParams.get("ps")]).toEqual([
      PROJECT,
      "alert_status",
      "main",
      "1000",
    ]);
    expect(calls.map((call) => call.url.searchParams.get("p"))).toEqual(["1", "2"]);
  });

  it("is empty when Sonar has no history, and retries a gateway error like the other calls", async () => {
    const empty = JSON.stringify({ paging: { pageIndex: 1, pageSize: 1000, total: 0 }, measures: [{ metric: "alert_status", history: [] }] });
    const { client, calls } = makeClient((_url, index) => (index === 0 ? json("{}", 503) : json(empty)));
    expect(await client.getGateHistory(PROJECT, "main")).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});

describe("getBranchGate", () => {
  it("reads the live gate of a branch with its conditions", async () => {
    const body = JSON.stringify({
      projectStatus: {
        status: "ERROR",
        conditions: [{ status: "ERROR", metricKey: "new_duplicated_lines_density", comparator: "GT", errorThreshold: "3", actualValue: "12.0" }],
      },
    });
    const { client, calls } = makeClient(() => json(body));
    const gate = await client.getBranchGate(PROJECT, "main");
    expect(gate.status).toBe("ERROR");
    expect(gate.conditions[0]).toMatchObject({ metricKey: "new_duplicated_lines_density", actualValue: "12.0" });
    expect(calls[0]!.url.searchParams.get("projectKey")).toBe(PROJECT);
    expect(calls[0]!.url.searchParams.get("branch")).toBe("main");
    expect(calls[0]!.url.searchParams.has("pullRequest")).toBe(false);
  });
});
