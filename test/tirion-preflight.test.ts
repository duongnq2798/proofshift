import { describe, expect, it, vi } from "vitest";
import {
  checkTirionRunnable,
  describePreflightFailure,
  PREFLIGHT_TIMEOUT_MS,
  type PreflightRunner,
} from "../src/tirion-preflight.js";

describe("checkTirionRunnable", () => {
  it("runs `tirion --version` with the Tirion environment and a timeout, and passes", async () => {
    const run = vi.fn<PreflightRunner>(async () => undefined);
    const env = { PATH: "/bin", HOME: "/h", SECRET_X: "s" };
    expect(await checkTirionRunnable({ run, env })).toBeUndefined();
    expect(run).toHaveBeenCalledExactlyOnceWith("tirion", ["--version"], {
      timeoutMs: PREFLIGHT_TIMEOUT_MS,
      env: { PATH: "/bin", HOME: "/h" },
    });
  });

  it("uses the command runTirion will use", async () => {
    const run = vi.fn<PreflightRunner>(async () => undefined);
    await checkTirionRunnable({ run, command: "/opt/fake/tirion" });
    expect(run.mock.calls[0]?.[0]).toBe("/opt/fake/tirion");
  });

  it("says why when the command is not found, exits non-zero or times out", async () => {
    const fail = (error: object): PreflightRunner => () => Promise.reject(Object.assign(new Error("boom"), error));
    expect(await checkTirionRunnable({ run: fail({ code: "ENOENT" }) })).toBe("tirion was not found on PATH");
    expect(await checkTirionRunnable({ run: fail({ code: 2 }) })).toBe("tirion --version exited with code 2");
    expect(await checkTirionRunnable({ run: fail({ killed: true, signal: "SIGTERM" }), timeoutMs: 5000 })).toBe(
      "tirion --version timed out after 5s",
    );
    expect(describePreflightFailure("tirion", new Error("odd"), 1000)).toBe("odd");
    expect(describePreflightFailure("tirion", "text", 1000)).toBe("text");
  });

  it("really runs a command: node passes, a missing binary fails with ENOENT", async () => {
    const env = { PATH: process.env["PATH"] ?? "" };
    expect(await checkTirionRunnable({ command: process.execPath, env })).toBeUndefined();
    expect(await checkTirionRunnable({ command: "tirion-does-not-exist-p12l", env })).toBe(
      "tirion-does-not-exist-p12l was not found on PATH",
    );
  });
});
