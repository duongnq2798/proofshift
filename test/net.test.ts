import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { applyConnectAttemptTimeout, CONNECT_ATTEMPT_ENV, connectAttemptMs, DEFAULT_CONNECT_ATTEMPT_MS } from "../src/net.js";

function applied(env: NodeJS.ProcessEnv): { ms: number; set: number[]; warnings: string[] } {
  const set: number[] = [];
  const warnings: string[] = [];
  const ms = applyConnectAttemptTimeout(env, { set: (value) => void set.push(value), warn: (line) => void warnings.push(line) });
  return { ms, set, warnings };
}

describe("connectAttemptMs", () => {
  it("defaults to 2000 ms", () => {
    expect(DEFAULT_CONNECT_ATTEMPT_MS).toBe(2000);
    expect(connectAttemptMs({}, () => undefined)).toBe(2000);
    expect(connectAttemptMs({ [CONNECT_ATTEMPT_ENV]: "  " }, () => undefined)).toBe(2000);
  });

  it.each(["abc", "-5", "0", "9", "2.5", "1e1x"])("warns and uses the default for %s", (raw) => {
    const warn = vi.fn();
    expect(connectAttemptMs({ [CONNECT_ATTEMPT_ENV]: raw }, warn)).toBe(2000);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain(CONNECT_ATTEMPT_ENV);
  });
});

describe("applyConnectAttemptTimeout", () => {
  it("sets the default with no override, and says nothing", () => {
    expect(applied({})).toEqual({ ms: 2000, set: [2000], warnings: [] });
  });

  it("sets the value of the environment override", () => {
    expect(applied({ [CONNECT_ATTEMPT_ENV]: "3500" })).toEqual({ ms: 3500, set: [3500], warnings: [] });
  });

  it("warns about an invalid override and sets the default", () => {
    const result = applied({ [CONNECT_ATTEMPT_ENV]: "soon" });
    expect(result.set).toEqual([2000]);
    expect(result.warnings).toHaveLength(1);
  });
});

describe("the CLI entry", () => {
  const before = getDefaultAutoSelectFamilyAttemptTimeout();

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    setDefaultAutoSelectFamilyAttemptTimeout(before);
  });

  it("applies 2 s at start-up, for any subcommand", async () => {
    setDefaultAutoSelectFamilyAttemptTimeout(250);
    vi.stubEnv(CONNECT_ATTEMPT_ENV, "");
    expect(await main(["nope"])).toBe(2);
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(2000);
  });

  it("applies the environment override", async () => {
    vi.stubEnv(CONNECT_ATTEMPT_ENV, "4000");
    await main(["nope"]);
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(4000);
  });

  it("warns about an invalid override and falls back to 2 s", async () => {
    vi.stubEnv(CONNECT_ATTEMPT_ENV, "fast");
    await main(["nope"]);
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(2000);
    expect(console.warn).toHaveBeenCalledOnce();
  });
});
