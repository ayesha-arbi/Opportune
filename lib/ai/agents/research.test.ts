import { describe, expect, it } from "vitest";
import {
  deadlineCheck,
  isTrustedUrl,
  parseReport,
} from "@/lib/ai/agents/research";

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
        background: "Run every year since 2015.",
        requirements: ["Student ID", "Team of 2-4"],
        selection_criteria: ["Novelty", "Impact"],
        verified_deadline: "2026-10-15T23:59:59Z",
        past_winners: "Teams from MIT and Stanford won in 2025.",
        past_alumni: {
          summary: "Most winners were CS students.",
          notable_alumni: ["Jane Doe — 2024 winner"],
          patterns: ["Strong demo videos"],
          extra: "ignored",
        },
        application_process: ["Register", "Submit demo"],
        application_tips: ["Keep the video under 2 minutes"],
        notable_facts: ["$10k prize pool"],
        sources: [
          { claim: "Deadline is Oct 15", source_url: "https://a.com", quote: "q" },
          { claim: "bad entry", source_url: 42 },
        ],
      },
      "https://a.com",
      ["https://a.com", "https://a.com/alumni"],
    );

    expect(report).not.toBeNull();
    expect(report!.summary).toBe("A hackathon for students.");
    expect(report!.background).toBe("Run every year since 2015.");
    expect(report!.requirements).toEqual(["Student ID", "Team of 2-4"]);
    expect(report!.verified_deadline).toBe("2026-10-15T23:59:59Z");
    expect(report!.application_process).toEqual(["Register", "Submit demo"]);
    expect(report!.application_tips).toEqual(["Keep the video under 2 minutes"]);
    expect(report!.past_alumni).toEqual({
      summary: "Most winners were CS students.",
      notable_alumni: ["Jane Doe — 2024 winner"],
      patterns: ["Strong demo videos"],
    });
    expect(report!.fetched_url).toBe("https://a.com");
    expect(report!.fetched_urls).toEqual([
      "https://a.com",
      "https://a.com/alumni",
    ]);
    // Malformed source entries are dropped.
    expect(report!.sources).toHaveLength(1);
    expect(report!.sources[0].claim).toBe("Deadline is Oct 15");
  });

  it("coerces missing optional fields to safe defaults", () => {
    const report = parseReport({ summary: "Only a summary." }, null);
    expect(report).not.toBeNull();
    expect(report!.background).toBe("");
    expect(report!.requirements).toEqual([]);
    expect(report!.selection_criteria).toEqual([]);
    expect(report!.verified_deadline).toBeNull();
    expect(report!.past_winners).toBeNull();
    expect(report!.past_alumni).toBeNull();
    expect(report!.application_process).toEqual([]);
    expect(report!.application_tips).toEqual([]);
    expect(report!.sources).toEqual([]);
    expect(report!.fetched_url).toBeNull();
    expect(report!.fetched_urls).toEqual([]);
  });

  it("drops non-string array entries and caps lengths", () => {
    const report = parseReport(
      {
        summary: "s",
        requirements: ["ok", 123, null, "also ok"],
        notable_facts: Array(20).fill("fact"),
        past_alumni: { summary: "", notable_alumni: [1, 2], patterns: [] },
      },
      null,
    );
    expect(report!.requirements).toEqual(["ok", "also ok"]);
    expect(report!.notable_facts.length).toBeLessThanOrEqual(12);
    // Empty alumni objects collapse to null rather than an empty shell.
    expect(report!.past_alumni).toBeNull();
  });
});

describe("deadlineCheck", () => {
  it("reports not_stated when nothing was verified", () => {
    expect(deadlineCheck("2026-10-15T12:00:00Z", null)).toEqual({
      status: "not_stated",
      db_deadline: "2026-10-15T12:00:00Z",
      verified_deadline: null,
    });
    expect(deadlineCheck(null, null).status).toBe("not_stated");
  });

  it("reports only_on_page when the DB has no deadline", () => {
    expect(deadlineCheck(null, "2026-10-15T23:59:59Z")).toEqual({
      status: "only_on_page",
      db_deadline: null,
      verified_deadline: "2026-10-15T23:59:59Z",
    });
  });

  it("compares deadlines by calendar day", () => {
    expect(
      deadlineCheck("2026-10-15T12:00:00Z", "2026-10-15T23:59:59Z").status,
    ).toBe("matches");
    expect(
      deadlineCheck("2026-10-10T12:00:00Z", "2026-10-15T23:59:59Z").status,
    ).toBe("differs");
  });
});

describe("isTrustedUrl", () => {
  const hosts = ["example.org"];

  it("accepts the host and its subdomains over http(s)", () => {
    expect(isTrustedUrl("https://example.org/apply", hosts)).toBe(true);
    expect(isTrustedUrl("http://apply.example.org/faq", hosts)).toBe(true);
  });

  it("rejects other hosts, lookalikes, and non-http schemes", () => {
    expect(isTrustedUrl("https://evil.com/example.org", hosts)).toBe(false);
    expect(isTrustedUrl("https://notexample.org/", hosts)).toBe(false);
    expect(isTrustedUrl("javascript:alert(1)", hosts)).toBe(false);
    expect(isTrustedUrl("https://example.org.evil.com/", hosts)).toBe(false);
    expect(isTrustedUrl("not a url", hosts)).toBe(false);
  });
});
