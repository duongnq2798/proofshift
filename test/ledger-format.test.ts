import { describe, expect, it } from "vitest";
import { formatComplexityDetail, formatGateDetail, formatMeasuresDetail, parseKeyValues } from "../src/ledger-format.js";

describe("ledger details", () => {
  it("writes measures as target and metric pairs", () => {
    expect(formatMeasuresDetail("timber", { ncloc: "10", bugs: "0" })).toBe("target=timber ncloc=10 bugs=0");
    expect(formatMeasuresDetail("timber", {})).toBe("target=timber");
  });

  it("writes the gate with its failed conditions, or none", () => {
    expect(formatGateDetail(7, "ERROR", ["a", "b"])).toBe("pr=7 status=ERROR failed=a,b");
    expect(formatGateDetail(7, "OK", [])).toBe("pr=7 status=OK failed=none");
  });

  it("writes the complexity of a file", () => {
    expect(formatComplexityDetail(7, "src/a.ts", 40, 31)).toBe("pr=7 file=src/a.ts base=40 head=31");
  });

  it("reads them back, the first occurrence of a word winning", () => {
    const pairs = parseKeyValues("route=fixer usdMicros=2000 tokens=18 reason=tokens=99 is not read");
    expect(pairs.get("route")).toBe("fixer");
    expect(pairs.get("usdMicros")).toBe("2000");
    expect(pairs.get("tokens")).toBe("18");
    expect(parseKeyValues("no pairs here").size).toBe(0);
    expect(parseKeyValues("pr=7 file=src/a.ts").get("file")).toBe("src/a.ts");
  });

  it("skips non-word prefixes and handles long runs without a pair", () => {
    expect(parseKeyValues("1abc=2 -x-y=3").get("abc")).toBe("2");
    expect(parseKeyValues("-x-y=3").get("x-y")).toBe("3");
    expect(parseKeyValues("1=a=b").get("a")).toBe("b");
    expect(parseKeyValues("123=4").size).toBe(0);
    expect(parseKeyValues("a".repeat(50_000)).size).toBe(0);
  });
});
