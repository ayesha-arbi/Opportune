import { describe, expect, it } from "vitest";
import { parseReport } from "@/lib/ai/agents/research";

describe("parseReport", () => {
  it("returns null when summary is missing", () => {
    expect(parseReport({ requirements: ["x"] }, "https://a.com")).toBeNull();
    expect(parseReport(null, null)).toBeNull();
    expect(parseReport("string", null)).toBeNull();
  });

  it("parses a well-formed report", () => {
    const report = parseReport(
      {
        summary: "A hackathon for students.",
        requirements: ["Student ID", "Team of 2-4"],
        selection_criteria: ["Novelty", "Impact"],
        verified_deadline: "2026-10-15T23:59:59Z",
        past_winners: "Teams from MIT and Stanford won in 2025.",
        notable_facts: ["$10k prize pool"],
        sources: [
          { claim: "Deadline is Oct 15", source_url: "https://a.com" },
          { claim: "bad entry", source_url: 42 },
        ],
      },
      "https://a.com",
    );

    expect(report).not.toBeNull();
    expect(report!.summary).toBe("A hackathon for students.");
    expect(report!.requirements).toEqual(["Student ID", "Team of 2-4"]);
    expect(report!.verified_deadline).toBe("2026-10-15T23:59:59Z");
    expect(report!.fetched_url).toBe("https://a.com");
    // Malformed source entries are dropped.
    expect(report!.sources).toHaveLength(1);
    expect(report!.sources[0].claim).toBe("Deadline is Oct 15");
  });

  it("coerces missing optional fields to safe defaults", () => {
    const report = parseReport({ summary: "Only a summary." }, null);
    expect(report).not.toBeNull();
    expect(report!.requirements).toEqual([]);
    expect(report!.selection_criteria).toEqual([]);
    expect(report!.verified_deadline).toBeNull();
    expect(report!.past_winners).toBeNull();
    expect(report!.sources).toEqual([]);
    expect(report!.fetched_url).toBeNull();
  });

  it("drops non-string array entries and caps lengths", () => {
    const report = parseReport(
      {
        summary: "s",
        requirements: ["ok", 123, null, "also ok"],
        notable_facts: Array(20).fill("fact"),
      },
      null,
    );
    expect(report!.requirements).toEqual(["ok", "also ok"]);
    expect(report!.notable_facts.length).toBeLessThanOrEqual(10);
  });
});
