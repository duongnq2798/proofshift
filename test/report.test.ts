import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildReport,
  discordSummary,
  loadReportInput,
  parseReportArgs,
  postToDiscord,
  reportCommand,
} from "../src/report.js";
import { describeTriage, findCrashes, sonarWaitMs, splitSessions, summarizeSpend } from "../src/report-ledger.js";
import { collectMeasures } from "../src/report-measures.js";
import type { ReportInput } from "../src/report-types.js";
import { CheckpointStore, Ledger, type LedgerEvent } from "../src/store.js";
import { FIXTURE_DATE, reportFixture } from "./fixtures/report-fixture.js";

const HEADLINE = "2 crew runs, 6h58m of work · 3 PRs merged · 3 Sonar issues closed · 4 refused · 1 still open · 1 crash at 03:12, resumed cleanly · $0.71";

const EMPTY: ReportInput = { date: FIXTURE_DATE, events: [], records: [], targets: [] };

function section(markdown: string, title: string): string {
  const start = markdown.indexOf(`## ${title}`);
  const next = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

describe("the morning report from the fixture ledger", () => {
  const built = buildReport(reportFixture());

  it("matches the Markdown snapshot", () => {
    expect(built.markdown).toMatchSnapshot();
  });

  it("opens with a one-line headline built from the ledger", () => {
    expect(built.document.headline).toBe(HEADLINE);
    expect(built.markdown).toContain(`**${HEADLINE}**`);
  });

  it("has the seven parts in the order of the spec", () => {
    const titles = [...built.markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(titles).toEqual([
      "Needs you",
      "What shipped",
      "Before → after",
      "What broke, and what we did about it",
      "What we refused to touch",
      "Receipt",
    ]);
  });

  it("lists at most three items under Needs you, each with a link", () => {
    const needs = section(built.markdown, "Needs you");
    const items = needs.split("\n").filter((line) => line.startsWith("- "));
    expect(items).toHaveLength(3);
    for (const item of items) expect(item).toMatch(/\]\(https:\/\/(github\.com|sonarcloud\.io)\//);
    expect(needs).toContain("(now SONAR_PENDING)");
    expect(needs).toContain("1 more item below");
  });

  it("shows the merged PRs with complexity, gates, attempts and cost", () => {
    const shipped = section(built.markdown, "What shipped");
    expect(shipped).toContain("[#11](https://github.com/owner/timber/pull/11) | S2871 | src/sort.ts | 40 → 31 (-9) | passed | pass, no-regression 8 → 8 defects | 1 | $0.09");
    expect(shipped).toContain("22 → 17 (-5) | passed (after 1 failed) | pass, no-regression 8 → 8 defects | 2 | $0.20");
    expect(shipped).toContain("src/render.ts | unknown | passed | pass, no-regression 8 → 8 defects | 1 | $0.11");
  });

  it("compares the first start with the last end, and says unknown for a missing measure", () => {
    const table = section(built.markdown, "Before → after");
    expect(table).toContain("| code_smells | 118 | 109 | -9 |");
    expect(table).toContain("| cognitive_complexity | 912 | 884 | -28 |");
    expect(table).toContain("| sqale_rating | B | B | unchanged |");
    expect(table).toContain("| security_rating | A | unknown | unknown |");
  });

  it("tells the crash, the failed gate, the permission request and the error", () => {
    const broke = section(built.markdown, "What broke, and what we did about it");
    expect(broke).toContain("- **03:12** Crash. This is the last ledger entry before the kill. In flight: S1192 in src/render.ts.");
    expect(broke).toContain("- **03:14** We restarted after 2m30s down. We resumed cleanly");
    expect(broke).toContain("Reconcile d4d4d4d4d4: resume:");
    expect(broke).toContain("Reconcile skipped 6 issues that were already done.");
    expect(broke).toContain("Sonar gate failed on PR #12 (new_violations). We fixed it and merged.");
    expect(broke).toContain("Tirion asked for something it may not do unattended. We refused; nobody was woken up.");
    expect(broke).toContain("Attempt failed before the PR (Tirion ended with permission_fail");
    expect(broke).toContain("Error from crew on a7a7a7a7a7: workflow cancelled in SONAR_PENDING");
  });

  it("gives every refusal its one-line reason", () => {
    const refused = section(built.markdown, "What we refused to touch");
    expect(refused).toContain("c3c3c3c3c3 · S1854 in .github/workflows/ci.yml — the file matches refuse_paths in the config");
    expect(refused).toContain("f6f6f6f6f6 · S6544 in src/api.ts — needs a human: changes the public API");
    expect(refused).toContain("e5e5e5e5e5 · S4144 in src/auth.ts — retries exhausted (Tirion ended with permission_fail");
    expect(refused).toContain("88b8b8b8b8 · S3358 in src/mesh.ts — behavior regression, retries exhausted (behavior gate failed:");
  });

  it("adds up the receipt from the ledger", () => {
    const receipt = section(built.markdown, "Receipt");
    expect(receipt).toContain("| Crew runs | 2 runs |");
    expect(receipt).toContain("| Working time (sum of the crew runs) | 6h58m |");
    expect(receipt).toContain("| First event to last event (includes idle time between runs) | 7h00m |");
    expect(receipt).toContain("| Down after a crash | 2m30s |");
    expect(receipt).toContain("| Tirion runs | 9 |");
    expect(receipt).toContain("| Triage | model |");
    expect(receipt).toContain("| Omega triage calls | 7 |");
    expect(receipt).toContain("| Omega (triage) | $0.01 · 12900 tokens |");
    expect(receipt).toContain("| Tirion | $0.69 · tokens unknown (Tirion reports USD only) |");
    expect(receipt).toContain("| Total spend | $0.71 |");
    expect(receipt).toContain("| Waiting on SonarQube (wall clock: at least one PR waiting) | 1h16m |");
    expect(receipt).toContain("| Waiting on SonarQube, summed over PRs | 1h16m |");
    expect(receipt).toContain("| Working vs waiting (time we were up) | 82% working, 18% waiting |");
  });
});

describe("the HTML page", () => {
  const { html } = buildReport(reportFixture());

  it("is one self-contained page: no script, no asset, a light/dark palette and an A4 print rule", () => {
    expect(html).not.toMatch(/<script|<link|<img|@import|url\(/);
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("size: A4");
    expect(html).toContain("system-ui");
  });

  it("holds http(s) URLs only as links to GitHub PRs and SonarQube", () => {
    const urls = html.match(/https?:\/\/[^\s"'<>)]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(/^https:\/\/(github\.com\/owner\/timber\/pull\/\d+|sonarcloud\.io\/)/);
  });

  it("says what the Markdown says", () => {
    expect(html).toContain(`<h1>${HEADLINE.replace("&", "&amp;")}</h1>`);
    expect(html).toContain('<a href="https://github.com/owner/timber/pull/11">#11</a>');
  });

  it("escapes what the ledger holds", () => {
    const input = reportFixture();
    const events: LedgerEvent[] = [...input.events, { ts: "2026-12-23T05:00:40.000Z", agent: "crew", kind: "error", detail: "<b>&\"x\"" }];
    expect(buildReport({ ...input, events }).html).toContain("&lt;b&gt;&amp;&quot;x&quot;");
  });
});

describe("unknown values", () => {
  it("prints unknown for everything when there is no ledger and no checkpoint", () => {
    const { markdown } = buildReport(EMPTY);
    expect(markdown).toContain("**Night shift unknown · unknown PRs merged · unknown Sonar issues closed · unknown refused · unknown still open · unknown · unknown**");
    expect(section(markdown, "What shipped")).toContain("unknown");
    expect(section(markdown, "Before → after")).toContain("unknown");
    expect(section(markdown, "Receipt")).toContain("| Working time (sum of the crew runs) | unknown |");
    expect(section(markdown, "Receipt")).toContain("| First event to last event (includes idle time between runs) | unknown |");
    expect(section(markdown, "Receipt")).toContain("| Tirion runs | unknown |");
  });

  it("prints unknown for the numbers a merged PR has no record of", () => {
    const input = reportFixture();
    const events = input.events.filter((event) => event.key !== "a1a1a1a1a1" || event.kind === "transition");
    const { markdown } = buildReport({ ...input, events });
    expect(section(markdown, "What shipped")).toContain("| S2871 | src/sort.ts | unknown | unknown | unknown | 1 | unknown |");
  });

  it("uses the last ledger transition when a checkpoint is missing", () => {
    const input = reportFixture();
    const { markdown } = buildReport({ ...input, records: input.records.filter((record) => record.key !== "f6f6f6f6f6") });
    expect(section(markdown, "What we refused to touch")).toContain("f6f6f6f6f6 · unknown in unknown — needs a human: changes the public API");
  });

  it("says so when nothing broke and nothing was refused", () => {
    const events: LedgerEvent[] = [
      { ts: "2026-12-22T22:00:00.000Z", agent: "crew", kind: "sweep", detail: "0 stale Tirion session(s) swept" },
      { ts: "2026-12-22T23:00:00.000Z", agent: "crew", kind: "finished", detail: "backlog-empty after 1h00m, 0 issue(s) run" },
    ];
    const { markdown } = buildReport({ ...EMPTY, events });
    expect(markdown).toContain("**Night shift 1h00m · 0 PRs merged · 0 Sonar issues closed · 0 refused · 0 still open · no crashes · $0.00**");
    expect(markdown).toContain("Nothing is waiting for you.");
    expect(markdown).toContain("Nothing broke tonight");
    expect(markdown).toContain("We refused nothing.");
    expect(markdown).toContain("We merged nothing.");
  });

  describe("runs with an unknown cost", () => {
    const at = (minute: string): string => `2026-12-22T22:${minute}:00.000Z`;
    const tirion = (minute: string, detail: string): LedgerEvent => ({ ts: at(minute), agent: "fixer", kind: "tirion", detail, key: "a1a1a1a1a1" });
    const events: LedgerEvent[] = [
      { ts: at("00"), agent: "crew", kind: "sweep", detail: "" },
      tirion("10", "class=ok exit=0 usdMicros=unknown (the budget counts $0.25 for this run)"),
      tirion("20", "class=ok exit=0 usdMicros=90000"),
      { ts: at("59"), agent: "crew", kind: "finished", detail: "backlog-empty after 59m00s, 1 issue(s) run" },
    ];

    it("prints unknown, never $0.00, and counts the runs in their own line", () => {
      const { markdown, document } = buildReport({ ...EMPTY, events });
      const receipt = section(markdown, "Receipt");
      expect(receipt).toContain("| Tirion runs | 2 |");
      expect(receipt).toContain("| Tirion | $0.09 known + 1 run of unknown cost (no result file) · tokens unknown (Tirion reports USD only) |");
      expect(receipt).toContain("| Runs with unknown cost | 1 (Tirion left no result file; the budget counted $0.25 for each) |");
      expect(receipt).toContain("| Total spend | $0.09 + unknown |");
      expect(document.headline).toContain("$0.09 + unknown");
    });

    it("prints just unknown when no run has a known cost, and shows no extra line when every cost is known", () => {
      const only = buildReport({ ...EMPTY, events: [events[0]!, events[1]!, events[3]!] });
      expect(section(only.markdown, "Receipt")).toContain("| Total spend | unknown |");
      const known = buildReport({ ...EMPTY, events: [events[0]!, events[2]!, events[3]!] });
      expect(section(known.markdown, "Receipt")).not.toContain("Runs with unknown cost");
      expect(summarizeSpend(events)).toMatchObject({ tirionMicros: 90_000, tirionUnknownRuns: 1, tirionRuns: 2 });
      expect(summarizeSpend(events).perKey.get("a1a1a1a1a1")).toEqual({ micros: 90_000, runs: 2, unknownRuns: 1 });
    });
  });

  describe("superseded records", () => {
    const at = (minute: string): string => `2026-12-22T22:${minute}:00.000Z`;
    const retired = (key: string, minute: string, reason: string): LedgerEvent[] => [
      { ts: at(minute), agent: "scout", key, kind: "transition", from: "PR_OPEN", to: "REFUSED", detail: reason },
      { ts: at(minute), agent: "scout", key, kind: "superseded", detail: reason },
    ];
    const record = (key: string, prNumber: number | undefined, reason: string) => ({
      ...reportFixture().records[0]!,
      key,
      state: "REFUSED" as const,
      refusedReason: reason,
      ...(prNumber === undefined ? {} : { prNumber }),
    });
    const dup = "superseded by 1a03b9d338 (file changed since it was queued)";
    const events: LedgerEvent[] = [
      { ts: at("00"), agent: "crew", kind: "sweep", detail: "" },
      ...retired("d54bedba6f", "05", dup),
      ...retired("83598897e4", "06", "superseded by 1a03b9d338 (file changed since it was queued)"),
      ...retired("0123456789", "07", "resolved upstream: no longer open in SonarQube"),
      { ts: at("59"), agent: "crew", kind: "finished", detail: "backlog-empty after 59m00s, 0 issue(s) run" },
    ];
    const records = [
      record("d54bedba6f", 13, dup),
      record("83598897e4", 11, dup),
      record("0123456789", undefined, "resolved upstream: no longer open in SonarQube"),
    ];

    it("lists them, and the closed duplicate PRs, under what broke — and not as refusals", () => {
      const { markdown, document } = buildReport({ ...EMPTY, events, records });
      const broke = section(markdown, "What broke, and what we did about it");
      expect(broke).toContain(`retired, not run again (${dup}). PR #13 closed (superseded), branch kept.`);
      expect(broke).toContain("PR #11 closed (superseded), branch kept.");
      expect(broke).toContain("retired, not run again (resolved upstream: no longer open in SonarQube).");
      expect(broke).toContain("2 duplicate PRs closed (superseded). Cause: key included the file blob; fixed in P12b.");
      expect(broke).not.toContain("Nothing broke");
      expect(section(markdown, "What we refused to touch")).toContain("We refused nothing.");
      expect(document.headline).toContain("0 refused");
    });

    it("counts a single duplicate in the singular, and only those that had a PR", () => {
      const { markdown } = buildReport({ ...EMPTY, events: events.slice(0, 3), records: records.slice(0, 1) });
      expect(section(markdown, "What broke, and what we did about it")).toContain("1 duplicate PR closed (superseded).");
      const none = buildReport({ ...EMPTY, events: [events[0]!, ...retired("0123456789", "07", "resolved upstream: no longer open in SonarQube")], records: records.slice(2) });
      expect(section(none.markdown, "What broke, and what we did about it")).not.toContain("duplicate PR");
    });
  });

  it("lists an operator requeue under what broke, with the reason", () => {
    const input = reportFixture();
    const requeued: LedgerEvent = {
      ts: "2026-12-23T04:30:00.000Z",
      agent: "operator",
      key: "e5e5e5e5e5",
      kind: "requeued",
      detail: "the sandbox lacked a result folder",
    };
    const { markdown } = buildReport({ ...input, events: [...input.events, requeued] });
    expect(section(markdown, "What broke, and what we did about it")).toContain(
      "S4144 in src/auth.ts: an operator requeued it after we refused it (reason: the sandbox lacked a result folder).",
    );
  });

  it("lists a refusal because the behavior gate could not run under what broke", () => {
    const input = reportFixture();
    const refused: LedgerEvent = {
      ts: "2026-12-23T04:30:00.000Z",
      agent: "verifier",
      key: "e5e5e5e5e5",
      kind: "transition",
      from: "TIRION_RUNNING",
      to: "REFUSED",
      detail: "behavior gate could not run: baseline broken: Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@sentry/node'",
    };
    const { markdown } = buildReport({ ...input, events: [...input.events, refused] });
    expect(section(markdown, "What broke, and what we did about it")).toContain(
      "S4144 in src/auth.ts: behavior gate could not run: baseline broken: Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@sentry/node'. Refused without a Tirion retry; an operator can requeue it.",
    );
  });

  it("labels a sample", () => {
    const built = buildReport({ ...reportFixture(), banner: "Sample built from test data." });
    expect(built.markdown).toContain("> Sample built from test data.");
    expect(built.html).toContain('<p class="banner">Sample built from test data.</p>');
  });
});

describe("the ledger analysis", () => {
  const input = reportFixture();
  const sessions = splitSessions(input.events);

  it("says who triaged, and never shows a rules decision as a model decision", () => {
    const modes = (events: LedgerEvent[]) => summarizeSpend(events).triageModes;
    const triage = (mode?: "model" | "rules"): LedgerEvent => ({
      ts: "2026-12-22T20:00:00.000Z",
      agent: "triage",
      kind: "triage",
      detail: "route=fixer usdMicros=0 tokens=0 reason=r",
      ...(mode === undefined ? {} : { mode }),
    });
    expect(describeTriage(modes([triage("rules"), triage("rules")]))).toBe("rule-based, no model key on this machine");
    expect(describeTriage(modes([triage("model")]))).toBe("model");
    expect(describeTriage(modes([triage("rules"), triage("model")]))).toBe("1 rule-based, no model key on this machine; 1 by the model");
    expect(describeTriage(modes([triage()]))).toBe("1 with no mode recorded");
    expect(describeTriage(modes([]))).toBe("no triage decisions");
  });

  it("finds one crash between two sessions, and none when the last session ended", () => {
    expect(sessions).toHaveLength(2);
    const crashes = findCrashes(input.events, sessions);
    expect(crashes).toHaveLength(1);
    expect(crashes[0]).toMatchObject({ inFlight: ["d4d4d4d4d4"], clean: true, alreadyDone: 6 });
    expect(findCrashes(input.events, sessions.slice(1))).toEqual([]);
  });

  it("does not call a crash clean when an in-flight issue logged an error afterwards", () => {
    const failure: LedgerEvent = { ts: "2026-12-23T03:15:00.000Z", agent: "crew", kind: "error", detail: "boom", key: "d4d4d4d4d4" };
    const events = [...input.events, failure].sort((a, b) => a.ts.localeCompare(b.ts));
    expect(findCrashes(events, splitSessions(events))[0]?.clean).toBe(false);
  });

  it("counts the wait in SONAR_PENDING, and leaves out the time the crew was down", () => {
    const events: LedgerEvent[] = [
      { ts: "2026-12-22T22:00:00.000Z", agent: "crew", kind: "sweep", detail: "" },
      { ts: "2026-12-22T22:10:00.000Z", agent: "verifier", kind: "transition", key: "k", from: "PR_OPEN", to: "SONAR_PENDING", detail: "" },
      { ts: "2026-12-22T22:20:00.000Z", agent: "fixer", kind: "step", key: "k", detail: "" },
      { ts: "2026-12-22T22:30:00.000Z", agent: "crew", kind: "sweep", detail: "" },
      { ts: "2026-12-22T22:40:00.000Z", agent: "verifier", kind: "transition", key: "k", from: "SONAR_PENDING", to: "GATE_PASSED", detail: "" },
    ];
    const crashes = findCrashes(events, splitSessions(events));
    expect(sonarWaitMs(events, crashes)).toBe(20 * 60_000);
  });

  it("sums Tirion and Omega spend apart", () => {
    const spend = summarizeSpend(input.events);
    expect(spend).toMatchObject({ tirionMicros: 695_000, omegaMicros: 14_500, tirionRuns: 9, triageCalls: 7, omegaTokens: 12_900 });
    expect(summarizeSpend([]).omegaTokens).toBeUndefined();
  });

  it("reads the measures the crew logged", () => {
    const [timber] = collectMeasures(input.events);
    expect(timber?.rows.find((row) => row.metric === "ncloc")).toEqual({ metric: "ncloc", before: "4200", after: "4200", change: "0" });
    expect(collectMeasures([])).toEqual([]); // no measures_start, no table
  });
});

describe("the command", { timeout: 30_000 }, () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function night(): Promise<string> {
    dir = await mkdtemp(path.join(tmpdir(), "proofshift-report-"));
    const input = reportFixture();
    const ledger = new Ledger(dir, FIXTURE_DATE);
    for (const event of input.events) await ledger.append(event);
    const store = new CheckpointStore(path.join(dir, ".proofshift", "checkpoints"));
    for (const record of input.records) await store.save(record);
    await store.save({ ...input.records[0]!, key: "9999999999" }); // another night's issue: not in this ledger
    return dir;
  }

  it("parses and checks its arguments", () => {
    expect(parseReportArgs([])).toEqual({ config: "proofshift.yml" });
    expect(parseReportArgs(["--date", "2026-12-22", "--discord-webhook-env", "DISCORD_WEBHOOK_URL"])).toEqual({
      config: "proofshift.yml",
      date: "2026-12-22",
      discordWebhookEnv: "DISCORD_WEBHOOK_URL",
    });
    expect(() => parseReportArgs(["--date", "2026-02-31"])).toThrow(/real date/);
    expect(() => parseReportArgs(["--date", "yesterday"])).toThrow(/YYYY-MM-DD/);
    expect(() => parseReportArgs(["--discord-webhook-env", "https://discord.com/api/webhooks/1/x"])).toThrow(/NAME/);
    expect(() => parseReportArgs(["--nope"])).toThrow();
  });

  it("loads the ledger and only the checkpoints of the issues it mentions", async () => {
    const root = await night();
    const { input, warnings } = await loadReportInput({ root, date: FIXTURE_DATE, configFile: "missing.yml", offsetMinutes: 0 });
    expect(input.events).toHaveLength(reportFixture().events.length);
    expect(input.records.map((record) => record.key)).not.toContain("9999999999");
    expect(warnings.join("\n")).toMatch(/no links/);
  });

  it("writes runs/<date>/morning-report.md and .html", async () => {
    const root = await night();
    const lines: string[] = [];
    const sonar = { getIssueClosure: vi.fn(), listAnalyses: vi.fn(), getGateHistory: vi.fn(), getBranchGate: vi.fn() };
    await reportCommand(["--date", FIXTURE_DATE], { root, env: {}, print: (line) => lines.push(line), sonar });
    const markdown = await readFile(path.join(root, "runs", FIXTURE_DATE, "morning-report.md"), "utf8");
    const html = await readFile(path.join(root, "runs", FIXTURE_DATE, "morning-report.html"), "utf8");
    // The config is missing, so no target is known and nothing is asked of SonarQube: every result is unknown.
    expect(sonar.getIssueClosure).not.toHaveBeenCalled();
    expect(markdown).toContain("2 crew runs, 6h58m of work · 3 PRs merged · unknown Sonar issues closed");
    expect(html).toContain("<!doctype html>");
    expect(lines.some((line) => line.startsWith("wrote "))).toBe(true);
  });

  it("still writes a report, full of unknowns, for a night with no ledger", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "proofshift-report-"));
    const lines: string[] = [];
    await reportCommand(["--date", "2026-01-01"], { root: dir, env: {}, print: (line) => lines.push(line) });
    expect((await readFile(path.join(dir, "runs", "2026-01-01", "morning-report.md"), "utf8"))).toContain("Night shift unknown");
    expect(lines.join("\n")).toMatch(/no ledger events/);
  });
});

describe("Discord", () => {
  const document = buildReport(reportFixture()).document;

  it("summarises the headline and the needs-you list, within Discord's limit", () => {
    const text = discordSummary(document);
    expect(text.startsWith(`**${HEADLINE}**`)).toBe(true);
    expect(text).toContain("Needs you:");
    expect(text.length).toBeLessThanOrEqual(1900);
  });

  it("posts JSON to the webhook, and refuses a URL that is not https", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await postToDiscord("https://discord.example/hook", "hello", fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith("https://discord.example/hook", expect.objectContaining({ method: "POST", body: '{"content":"hello"}' }));
    await expect(postToDiscord("http://discord.example/hook", "x", fetchImpl)).rejects.toThrow(/https/);
  });

  it("warns instead of failing, and never prints the webhook URL", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "proofshift-report-"));
    try {
      const lines: string[] = [];
      const secret = "https://discord.example/api/webhooks/1/SECRET";
      const failing = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
      const deps = { root: dir, print: (line: string) => lines.push(line), fetch: failing };
      await reportCommand(["--date", "2026-01-01", "--discord-webhook-env", "HOOK"], { ...deps, env: { HOOK: secret } });
      await reportCommand(["--date", "2026-01-01", "--discord-webhook-env", "HOOK"], { ...deps, env: {} });
      const output = lines.join("\n");
      expect(output).toContain("Discord post failed: Discord answered HTTP 500");
      expect(output).toContain("HOOK is not set");
      expect(output).not.toContain("SECRET");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
