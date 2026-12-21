import { z } from "zod";
import { ISSUE_TYPES, SEVERITIES, severityRank, type Severity } from "./config.js";
import { withNetworkRetry } from "./retry.js";

export const DEFAULT_SONAR_URL = "https://sonarcloud.io";
export const DEFAULT_STATUSES = ["OPEN", "CONFIRMED", "REOPENED"];
const PAGE_SIZE = 500;
const MAX_RETRIES = 4;
const BASE_BACKOFF_MS = 500;
const MAX_RULE_DESC = 4000;

/** The measures the morning report compares at the start and the end of the night. */
export const REPORT_METRICS = [
  "ncloc",
  "bugs",
  "vulnerabilities",
  "code_smells",
  "cognitive_complexity",
  "sqale_rating",
  "reliability_rating",
  "security_rating",
] as const;

export type IssueType = (typeof ISSUE_TYPES)[number];
export type GateStatus = "OK" | "ERROR" | "NONE";

export interface SonarIssue {
  key: string;
  rule: string;
  severity: Severity;
  type: IssueType;
  component: string;
  filePath: string;
  line: number | undefined;
  message: string;
  status: string;
}

export interface GateCondition {
  status: string;
  metricKey: string;
  comparator?: string;
  errorThreshold?: string;
  actualValue?: string;
}

export interface PullRequestGate {
  status: GateStatus;
  conditions: GateCondition[];
}

/** One value of the `alert_status` (quality gate) history of a branch. */
export interface GateHistoryPoint {
  date: string;
  value: string;
}

export interface PullRequestAnalysis {
  gateStatus: GateStatus;
  commitSha: string;
  analysisDate: string | undefined;
}

/** Where one issue stands, whatever its status: the morning report asks which analysis closed it. */
export interface IssueClosure {
  status: string;
  resolution: string | undefined;
  closeDate: string | undefined;
}

/** One analysis of the project's main branch. */
export interface AnalysisInfo {
  date: string;
  revision: string | undefined;
}

export interface SonarRule {
  key: string;
  name: string;
  htmlDesc: string;
}

export interface IssueQuery {
  types: readonly IssueType[];
  maxSeverity: Severity;
  statuses?: readonly string[];
  /** Only the issues of this pull request's analysis. */
  pullRequest?: number;
}

export interface SonarClientOptions {
  baseUrl?: string;
  token?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Told once per retry of a network failure (a warning for the ledger). */
  onRetry?: (message: string) => void | Promise<void>;
}

/** Gateway errors are as transient as a dropped connection: they retry on the network schedule. */
const GATEWAY_STATUSES: readonly number[] = [502, 503, 504];

export class SonarError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "SonarError";
  }
}

const IssueSchema = z.object({
  key: z.string(),
  rule: z.string(),
  severity: z.enum(SEVERITIES),
  type: z.enum(ISSUE_TYPES),
  component: z.string(),
  line: z.number().optional(),
  message: z.string(),
  status: z.string(),
});

const IssuePageSchema = z.object({
  paging: z.object({ pageIndex: z.number(), pageSize: z.number(), total: z.number() }),
  issues: z.array(IssueSchema),
});

const MeasuresSchema = z.object({
  component: z.object({ measures: z.array(z.object({ metric: z.string(), value: z.string().optional() })) }),
});

const GateSchema = z.object({
  projectStatus: z.object({
    status: z.string(),
    conditions: z
      .array(
        z.object({
          status: z.string(),
          metricKey: z.string(),
          comparator: z.string().optional(),
          errorThreshold: z.string().optional(),
          actualValue: z.string().optional(),
        }),
      )
      .default([]),
  }),
});

const PullRequestListSchema = z.object({
  pullRequests: z.array(
    z.object({
      key: z.string(),
      status: z.object({ qualityGateStatus: z.string().optional() }).optional(),
      analysisDate: z.string().optional(),
      commit: z.object({ sha: z.string() }).optional(),
    }),
  ),
});

const AnalysesSchema = z.object({
  analyses: z.array(z.object({ revision: z.string().optional() })),
});

const AnalysisListSchema = z.object({
  paging: z.object({ pageIndex: z.number(), pageSize: z.number(), total: z.number() }),
  analyses: z.array(z.object({ date: z.string(), revision: z.string().optional() })),
});

const GateHistorySchema = z.object({
  paging: z.object({ pageIndex: z.number(), pageSize: z.number(), total: z.number() }),
  measures: z.array(
    z.object({
      metric: z.string(),
      history: z.array(z.object({ date: z.string(), value: z.string().optional() })).default([]),
    }),
  ),
});

const IssueStateSchema = z.object({
  issues: z.array(
    z.object({
      key: z.string(),
      status: z.string(),
      resolution: z.string().optional(),
      closeDate: z.string().optional(),
    }),
  ),
});

const RuleSchema = z.object({
  rule: z.object({
    key: z.string(),
    name: z.string(),
    htmlDesc: z.string().optional(),
    descriptionSections: z.array(z.object({ content: z.string() })).optional(),
  }),
});

function toGateStatus(value: string | undefined): GateStatus {
  return value === "OK" || value === "ERROR" ? value : "NONE";
}

/** The `filePath` of an issue is the part of `component` after `project:`. */
export function parseFilePath(component: string): string {
  const colon = component.indexOf(":");
  return colon === -1 ? component : component.slice(colon + 1);
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

function stripTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 47) end--;
  return url.slice(0, end);
}

function trimDescription(html: string): string {
  return html.length > MAX_RULE_DESC ? html.slice(0, MAX_RULE_DESC) : html;
}

export class SonarClient {
  private readonly baseUrl: string;
  private readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onRetry: ((message: string) => void | Promise<void>) | undefined;

  constructor(options: SonarClientOptions = {}) {
    this.onRetry = options.onRetry;
    this.baseUrl = stripTrailingSlashes(options.baseUrl ?? DEFAULT_SONAR_URL);
    this.token = options.token ? options.token : undefined;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async searchIssues(project: string, query: IssueQuery): Promise<SonarIssue[]> {
    const statuses = query.statuses ?? DEFAULT_STATUSES;
    const severities = SEVERITIES.filter((s) => severityRank(s) <= severityRank(query.maxSeverity));
    const base: Record<string, string> = {
      componentKeys: project,
      resolved: "false",
      ps: String(PAGE_SIZE),
      types: query.types.join(","),
      severities: severities.join(","),
      statuses: statuses.join(","),
    };
    if (query.pullRequest !== undefined) base.pullRequest = String(query.pullRequest);
    const all: SonarIssue[] = [];
    for (let page = 1; ; page++) {
      const body = IssuePageSchema.parse(await this.getJson("/api/issues/search", { ...base, p: String(page) }));
      all.push(...body.issues.map(toIssue));
      const { pageIndex, pageSize, total } = body.paging;
      if (body.issues.length === 0 || pageIndex * pageSize >= total) break;
    }
    return all.filter((issue) => matchesQuery(issue, query, statuses));
  }

  /** `component` is a project key, or `<project>:<file path>` for one file. `scope` reads a pull request or another branch. */
  async getMeasures(
    component: string,
    metrics: readonly string[],
    scope: { pullRequest?: number; branch?: string } = {},
  ): Promise<Record<string, string>> {
    const params: Record<string, string> = { component, metricKeys: metrics.join(",") };
    if (scope.pullRequest !== undefined) params.pullRequest = String(scope.pullRequest);
    if (scope.branch !== undefined) params.branch = scope.branch;
    const raw = await this.getJson("/api/measures/component", params);
    const result: Record<string, string> = {};
    for (const m of MeasuresSchema.parse(raw).component.measures) {
      if (m.value !== undefined) result[m.metric] = m.value;
    }
    return result;
  }

  async getPullRequestGate(project: string, prNumber: number): Promise<PullRequestGate> {
    const raw = await this.getJson("/api/qualitygates/project_status", {
      projectKey: project,
      pullRequest: String(prNumber),
    });
    const { status, conditions } = GateSchema.parse(raw).projectStatus;
    return { status: toGateStatus(status), conditions };
  }

  /** The quality gate of a branch as it stands now (`api/qualitygates/project_status` with `branch`). */
  async getBranchGate(project: string, branch: string): Promise<PullRequestGate> {
    const raw = await this.getJson("/api/qualitygates/project_status", { projectKey: project, branch });
    const { status, conditions } = GateSchema.parse(raw).projectStatus;
    return { status: toGateStatus(status), conditions };
  }

  /**
   * Every `alert_status` value of a branch, oldest first (`api/measures/search_history`): `OK` or `ERROR` as of each
   * analysis date. The morning report reads the gate at a past time from it, so it says the same on a later day.
   */
  async getGateHistory(project: string, branch: string): Promise<GateHistoryPoint[]> {
    const points: GateHistoryPoint[] = [];
    for (let page = 1; ; page++) {
      const params = { component: project, metrics: "alert_status", branch, ps: "1000", p: String(page) };
      const body = GateHistorySchema.parse(await this.getJson("/api/measures/search_history", params));
      const entries = body.measures.find((item) => item.metric === "alert_status")?.history ?? [];
      for (const entry of entries) if (entry.value !== undefined) points.push({ date: entry.date, value: entry.value });
      const { pageIndex, pageSize, total } = body.paging;
      if (entries.length === 0 || pageIndex * pageSize >= total) break;
    }
    return points;
  }

  async getPullRequestAnalysis(project: string, prNumber: number): Promise<PullRequestAnalysis | undefined> {
    const raw = await this.getJson("/api/project_pull_requests/list", { project });
    const pr = PullRequestListSchema.parse(raw).pullRequests.find((p) => p.key === String(prNumber));
    if (!pr?.commit) return undefined;
    return {
      gateStatus: toGateStatus(pr.status?.qualityGateStatus),
      commitSha: pr.commit.sha,
      analysisDate: pr.analysisDate,
    };
  }

  /**
   * The commit SonarQube analysed last on the project's main branch (`revision` of the newest analysis), or
   * undefined when it has no analysis or the analysis carries no revision. Scout compares it with the tip of
   * the base branch, so it never reads issues from an analysis that predates the last merge.
   */
  async getLatestAnalysisRevision(project: string): Promise<string | undefined> {
    const raw = await this.getJson("/api/project_analyses/search", { project, ps: "1" });
    return AnalysesSchema.parse(raw).analyses[0]?.revision;
  }

  /** `status`, `resolution` and `closeDate` of one issue, open or closed; undefined when SonarQube does not list it. */
  async getIssueClosure(issueKey: string): Promise<IssueClosure | undefined> {
    const raw = await this.getJson("/api/issues/search", { issues: issueKey });
    const issue = IssueStateSchema.parse(raw).issues.find((item) => item.key === issueKey);
    return issue === undefined ? undefined : { status: issue.status, resolution: issue.resolution, closeDate: issue.closeDate };
  }

  /** Every analysis of the project's main branch, newest first. */
  async listAnalyses(project: string): Promise<AnalysisInfo[]> {
    const all: AnalysisInfo[] = [];
    for (let page = 1; ; page++) {
      const raw = await this.getJson("/api/project_analyses/search", { project, ps: String(PAGE_SIZE), p: String(page) });
      const body = AnalysisListSchema.parse(raw);
      all.push(...body.analyses.map((item) => ({ date: item.date, revision: item.revision })));
      const { pageIndex, pageSize, total } = body.paging;
      if (body.analyses.length === 0 || pageIndex * pageSize >= total) break;
    }
    return all;
  }

  async showRule(ruleKey: string, organization: string): Promise<SonarRule> {
    const raw = await this.getJson("/api/rules/show", { key: ruleKey, organization });
    const { rule } = RuleSchema.parse(raw);
    // Some responses carry no `htmlDesc`; fall back to the description sections.
    const html = rule.htmlDesc ?? (rule.descriptionSections ?? []).map((s) => s.content).join("\n");
    return { key: rule.key, name: rule.name, htmlDesc: trimDescription(html) };
  }

  private async getJson(endpoint: string, params: Record<string, string>): Promise<unknown> {
    const url = `${this.baseUrl}${endpoint}?${new URLSearchParams(params).toString()}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
    const response = await this.fetchWithRetry(url, headers);
    return response.json();
  }

  /** One request; a network failure or a 502/503/504 is tried again up to 3 times (2 s, 5 s, 10 s). 4xx never is. */
  private fetchOnce(url: string, headers: Record<string, string>): Promise<Response> {
    return withNetworkRetry(
      "SonarQube request",
      async () => {
        const response = await this.fetchImpl(url, { headers });
        if (GATEWAY_STATUSES.includes(response.status)) throw toError(response, url);
        return response;
      },
      { sleep: this.sleep, ...(this.onRetry === undefined ? {} : { onRetry: this.onRetry }) },
    );
  }

  private async fetchWithRetry(url: string, headers: Record<string, string>): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const response = await this.fetchOnce(url, headers);
      if (response.ok) return response;
      if (!isRetryable(response.status) || attempt >= MAX_RETRIES) throw toError(response, url);
      await this.sleep(BASE_BACKOFF_MS * 2 ** attempt);
    }
  }
}

function toIssue(raw: z.infer<typeof IssueSchema>): SonarIssue {
  return {
    key: raw.key,
    rule: raw.rule,
    severity: raw.severity,
    type: raw.type,
    component: raw.component,
    filePath: parseFilePath(raw.component),
    line: raw.line,
    message: raw.message,
    status: raw.status,
  };
}

function matchesQuery(issue: SonarIssue, query: IssueQuery, statuses: readonly string[]): boolean {
  return (
    query.types.includes(issue.type) &&
    severityRank(issue.severity) <= severityRank(query.maxSeverity) &&
    statuses.includes(issue.status)
  );
}

function toError(response: Response, url: string): SonarError {
  const { status } = response;
  if (status === 401 || status === 403) {
    return new SonarError(
      `SonarQube request denied (HTTP ${status}) for ${url}: a SONAR_TOKEN may be needed for this project`,
      status,
    );
  }
  return new SonarError(`SonarQube request failed (HTTP ${status}) for ${url}`, status);
}
