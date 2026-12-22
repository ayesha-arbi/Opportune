import { describe, expect, it } from "vitest";
import {
  expandSearchKeywords,
  filterByEducationAndKeywords,
  parseSearchArgs,
} from "@/lib/search";
import type { Opportunity } from "@/types/database";

function makeOpportunity(overrides: Partial<Opportunity>): Opportunity {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    title: "Test Opportunity",
    description: null,
    type: "hackathon",
    field_tags: [],
    eligibility: null,
    organizer: null,
    location: null,
    is_remote: null,
    deadline: null,
    start_date: null,
    end_date: null,
    prize_info: null,
    source_url: "https://example.com",
    source_name: null,
    application_url: null,
    is_active: true,
    embedding: null,
    embedding_model: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("parseSearchArgs", () => {
  it("returns empty args for non-object input", () => {
    expect(parseSearchArgs(null).type).toBeUndefined();
    expect(parseSearchArgs("junk").keywords).toBeUndefined();
    expect(parseSearchArgs(null).remote_only).toBe(false);
  });

  it("keeps valid types and drops invalid ones", () => {
    expect(parseSearchArgs({ type: "hackathon" }).type).toBe("hackathon");
    expect(parseSearchArgs({ type: "not-a-type" }).type).toBeUndefined();
  });

  it("caps array lengths and filters non-strings", () => {
    const args = parseSearchArgs({
      keywords: ["ai", 42, "", ...Array(20).fill("x")],
      field_tags: "not-an-array",
    });
    expect(args.keywords).toHaveLength(8);
    expect(args.keywords).toContain("ai");
    expect(args.field_tags).toBeUndefined();
  });

  it("trims semantic_query and caps length", () => {
    expect(parseSearchArgs({ semantic_query: "  find ai events  " }).semantic_query).toBe(
      "find ai events",
    );
    const long = parseSearchArgs({ semantic_query: "a".repeat(600) });
    expect(long.semantic_query).toHaveLength(500);
  });

  it("only sets remote_only when strictly true", () => {
    expect(parseSearchArgs({ remote_only: true }).remote_only).toBe(true);
    expect(parseSearchArgs({ remote_only: "true" }).remote_only).toBe(false);
  });
});

describe("expandSearchKeywords", () => {
  it("expands 'ai' into related ML terms", () => {
    const expanded = expandSearchKeywords(["AI"]);
    expect(expanded).toContain("machine learning");
    expect(expanded).toContain("deep learning");
    expect(expanded).toContain("ai");
  });

  it("keeps the original term and dedupes", () => {
    const expanded = expandSearchKeywords(["hackathon", "hackathon"]);
    expect(expanded.filter((k) => k === "hackathon")).toHaveLength(1);
  });
});

describe("filterByEducationAndKeywords", () => {
  const undergrad = makeOpportunity({
    title: "AI Hackathon",
    field_tags: ["machine learning"],
    eligibility: { edu_level: ["undergraduate"] },
  });
  const phdOnly = makeOpportunity({
    id: "00000000-0000-0000-0000-000000000002",
    title: "Research Fellowship",
    eligibility: { edu_level: ["phd"] },
  });
  const openToAll = makeOpportunity({
    id: "00000000-0000-0000-0000-000000000003",
    title: "Art Competition",
    eligibility: { edu_level: [] },
  });

  it("filters by education level, keeping rows with no level data", () => {
    const result = filterByEducationAndKeywords(
      [undergrad, phdOnly, openToAll],
      { education_level: "undergraduate" },
    );
    expect(result.map((r) => r.id)).toEqual([undergrad.id, openToAll.id]);
  });

  it("treats 'any' education level as no filter", () => {
    const result = filterByEducationAndKeywords([undergrad, phdOnly], {
      education_level: "any",
    });
    expect(result).toHaveLength(2);
  });

  it("matches keywords against title, description, tags, and organizer", () => {
    const withOrganizer = makeOpportunity({
      id: "00000000-0000-0000-0000-000000000004",
      title: "Something else",
      organizer: "ML Collective",
    });
    const result = filterByEducationAndKeywords(
      [withOrganizer, openToAll],
      { keywords: ["machine learning"] },
    );
    expect(result.map((r) => r.id)).toEqual([withOrganizer.id]);
  });

  it("loose mode matches synonym-expanded keywords", () => {
    const mlOpp = makeOpportunity({
      id: "00000000-0000-0000-0000-000000000005",
      title: "Deep Learning Sprint",
      field_tags: [],
    });
    const result = filterByEducationAndKeywords([mlOpp, openToAll], {
      keywords: ["ai"],
    }, true);
    expect(result.map((r) => r.id)).toContain(mlOpp.id);
  });

  it("handles string eligibility and field_tags from scraped rows", () => {
    const malformed = makeOpportunity({
      id: "00000000-0000-0000-0000-000000000006",
      title: "DESY Summer Student Program",
      field_tags: "machine learning" as unknown as string[],
      eligibility: {
        edu_level: "undergraduate, graduate" as unknown as string[],
        region: "global" as unknown as string[],
      },
    });
    const result = filterByEducationAndKeywords([malformed], {
      education_level: "graduate",
      keywords: ["machine learning"],
    });
    expect(result.map((r) => r.id)).toEqual([malformed.id]);
  });
});
