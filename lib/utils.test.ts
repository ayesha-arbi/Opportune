import { describe, expect, it } from "vitest";
import { normalizeEligibility, toStringList } from "@/lib/utils";

describe("toStringList", () => {
  it("splits comma or semicolon separated strings", () => {
    expect(toStringList("undergraduate, graduate")).toEqual([
      "undergraduate",
      "graduate",
    ]);
    expect(toStringList("Africa; Europe")).toEqual(["Africa", "Europe"]);
  });

  it("drops non-string array entries and empty values", () => {
    expect(toStringList(["ai", 42, "  ", "web3"])).toEqual(["ai", "web3"]);
    expect(toStringList(null)).toEqual([]);
  });
});

describe("normalizeEligibility", () => {
  it("coerces string edu_level/region into arrays", () => {
    expect(
      normalizeEligibility({
        edu_level: "undergraduate, graduate",
        region: "global",
      }),
    ).toEqual({
      edu_level: ["undergraduate", "graduate"],
      region: ["global"],
    });
  });

  it("drops invalid age_max and non-object input", () => {
    expect(normalizeEligibility({ age_max: "not-a-number" })).toEqual({});
    expect(normalizeEligibility("global")).toBeNull();
    expect(normalizeEligibility(null)).toBeNull();
  });

  it("preserves already-normalized arrays", () => {
    expect(
      normalizeEligibility({ edu_level: ["phd"], region: ["India"] }),
    ).toEqual({ edu_level: ["phd"], region: ["India"] });
  });
});
