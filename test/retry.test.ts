import { describe, expect, it, vi } from "vitest";
import type { Runner } from "../src/git.js";
import { describeError, isNetworkError, NETWORK_BACKOFF_MS, retryingRunner, withNetworkRetry } from "../src/retry.js";

function recorder() {
  const sleeps: number[] = [];
  const retries: string[] = [];
  return { sleeps, retries, options: { sleep: (ms: number) => Promise.resolve(void sleeps.push(ms)), onRetry: (m: string) => void retries.push(m) } };
}

function execError(stderr: string): Error {
  return Object.assign(new Error(`Command failed: gh pr list\n${stderr}`), { stderr });
}

describe("isNetworkError", () => {
  it.each([
    new TypeError("fetch failed"),
    Object.assign(new Error("x"), { code: "ECONNRESET" }),
    new Error("connect ETIMEDOUT 1.2.3.4:443"),
    new Error("getaddrinfo EAI_AGAIN api.github.com"),
    new Error("HTTP 502: Bad Gateway (https://api.github.com/graphql)"),
    new Error("gh: 503 Service Unavailable"),
    new Error("HTTP 504"),
    new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }),
    Object.assign(new Error("x"), { code: "UND_ERR_CONNECT_TIMEOUT" }),
    new Error("Connect Timeout Error", { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } }),
  ])("is true for %s", (error) => expect(isNetworkError(error)).toBe(true));

  it.each([new Error("HTTP 404: Not Found"), new Error("HTTP 422"), new Error("could not parse"), "plain", undefined])(
    "is false for %s",
    (error) => expect(isNetworkError(error)).toBe(false),
  );
});

describe("describeError", () => {
  const timeout = { code: "ETIMEDOUT", message: "connect ETIMEDOUT 18.66.102.99:443" };

  it("adds the code and message of the cause", () => {
    expect(describeError(new TypeError("fetch failed", { cause: timeout }))).toBe("fetch failed (ETIMEDOUT: connect ETIMEDOUT 18.66.102.99:443)");
  });

  it("adds only the part of the cause that exists", () => {
    expect(describeError(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))).toBe("fetch failed (ECONNRESET)");
    expect(describeError(new TypeError("fetch failed", { cause: { message: "socket hang up" } }))).toBe("fetch failed (socket hang up)");
  });

  it("reads the first sub-error of a happy-eyeballs AggregateError", () => {
    const cause = Object.assign(new AggregateError([new Error(timeout.message)], ""), { code: "ETIMEDOUT" });
    expect(describeError(new TypeError("fetch failed", { cause }))).toBe("fetch failed (ETIMEDOUT: connect ETIMEDOUT 18.66.102.99:443)");
  });

  it("leaves an error without a cause, and a message that already says it, alone", () => {
    expect(describeError(new Error("HTTP 404"))).toBe("HTTP 404");
    expect(describeError(new Error("connect ETIMEDOUT 1.2.3.4:443", { cause: { message: "connect ETIMEDOUT 1.2.3.4:443" } }))).toBe("connect ETIMEDOUT 1.2.3.4:443");
    expect(describeError("plain")).toBe("plain");
  });
});

describe("withNetworkRetry", () => {
  it("backs off 2 s, 5 s and 10 s", () => expect(NETWORK_BACKOFF_MS).toEqual([2000, 5000, 10_000]));

  it("returns the value of a call that fails once with `fetch failed`", async () => {
    const { sleeps, retries, options } = recorder();
    const call = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValue("ok");
    expect(await withNetworkRetry("a call", call, options)).toBe("ok");
    expect(sleeps).toEqual([2000]);
    expect(retries).toEqual(["retrying a call in 2s after: fetch failed (retry 1 of 3)"]);
  });

  it("names the cause code and message in the retry warning", async () => {
    const { retries, options } = recorder();
    const cause = { code: "ETIMEDOUT", message: "connect ETIMEDOUT 18.66.102.99:443" };
    const call = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed", { cause })).mockResolvedValue("ok");
    await withNetworkRetry("SonarQube request", call, options);
    expect(retries).toEqual(["retrying SonarQube request in 2s after: fetch failed (ETIMEDOUT: connect ETIMEDOUT 18.66.102.99:443) (retry 1 of 3)"]);
  });

  it("throws the last error after 3 retries", async () => {
    const { sleeps, options } = recorder();
    const call = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    await expect(withNetworkRetry("a call", call, options)).rejects.toThrow("fetch failed");
    expect(call).toHaveBeenCalledTimes(4);
    expect(sleeps).toEqual([2000, 5000, 10_000]);
  });

  it("throws any other error at once", async () => {
    const { sleeps, options } = recorder();
    const call = vi.fn().mockRejectedValue(new Error("HTTP 404"));
    await expect(withNetworkRetry("a call", call, options)).rejects.toThrow("HTTP 404");
    expect(call).toHaveBeenCalledOnce();
    expect(sleeps).toEqual([]);
  });
});

describe("retryingRunner", () => {
  it("retries `gh` after a network failure in its stderr, and names the cause in the warning", async () => {
    const { sleeps, retries, options } = recorder();
    const run = vi.fn<Runner>().mockRejectedValueOnce(execError("error connecting to api.github.com\nread tcp: ECONNRESET")).mockResolvedValue({ stdout: "[]", stderr: "" });
    expect(await retryingRunner(run, options)("gh", ["pr", "list"])).toEqual({ stdout: "[]", stderr: "" });
    expect(sleeps).toEqual([2000]);
    expect(retries).toEqual(["retrying gh pr list in 2s after: read tcp: ECONNRESET (retry 1 of 3)"]);
  });

  it("does not retry a gh 404, and runs git once", async () => {
    const { sleeps, options } = recorder();
    const run = vi.fn<Runner>().mockRejectedValue(execError("HTTP 404: Not Found"));
    await expect(retryingRunner(run, options)("gh", ["pr", "view", "1"])).rejects.toThrow("404");
    expect(run).toHaveBeenCalledOnce();
    const git = vi.fn<Runner>().mockRejectedValue(new TypeError("fetch failed"));
    await expect(retryingRunner(git, options)("git", ["fetch"])).rejects.toThrow("fetch failed");
    expect(git).toHaveBeenCalledOnce();
    expect(sleeps).toEqual([]);
  });
});
