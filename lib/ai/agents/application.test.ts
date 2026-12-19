import { describe, expect, it } from "vitest";
import { parseApplicationPlan } from "@/lib/ai/agents/application";

describe("parseApplicationPlan", () => {
  it("returns null for non-object input", () => {
    expect(parseApplicationPlan(null)).toBeNull();
    expect(parseApplicationPlan("nope")).toBeNull();
    expect(parseApplicationPlan([])).toBeNull();
  });

  it("parses a well-formed plan", () => {
    const plan = parseApplicationPlan({
      fit_summary: "Strong fit for a final-year CS student.",
      strengths: ["Two ML projects", 42],
      gaps: ["No leadership experience"],
      strategy: ["Lead with the ML projects.", "Mention the open-source work."],
      checklist: [
        { item: "Transcript", details: "Unofficial is fine" },
        { item: "bad entry" },
      ],
      drafts: [
        {
          title: "Personal statement",
          prompt: "Why this program?",
          draft: "I have always been interested in...",
          tips: ["Keep it specific", 42],
        },
        { title: 123, draft: "missing title" },
      ],
      next_steps: ["Ask a professor for a reference"],
    });

    expect(plan).not.toBeNull();
    expect(plan!.fit_summary).toBe("Strong fit for a final-year CS student.");
    expect(plan!.strengths).toEqual(["Two ML projects"]);
    expect(plan!.gaps).toEqual(["No leadership experience"]);
    expect(plan!.strategy).toEqual([
      "Lead with the ML projects.",
      "Mention the open-source work.",
    ]);
    expect(plan!.checklist).toEqual([
      { item: "Transcript", details: "Unofficial is fine" },
      { item: "bad entry", details: "" },
    ]);
    expect(plan!.drafts).toHaveLength(1);
    expect(plan!.drafts[0].title).toBe("Personal statement");
    expect(plan!.drafts[0].prompt).toBe("Why this program?");
    expect(plan!.drafts[0].tips).toEqual(["Keep it specific"]);
    expect(plan!.next_steps).toEqual(["Ask a professor for a reference"]);
  });

  it("returns null when there is no usable content", () => {
    expect(parseApplicationPlan({})).toBeNull();
  });

  it("defaults missing fields to empty values", () => {
    const plan = parseApplicationPlan({ fit_summary: "Good fit." });
    expect(plan).not.toBeNull();
    expect(plan!.fit_summary).toBe("Good fit.");
    expect(plan!.strengths).toEqual([]);
    expect(plan!.gaps).toEqual([]);
    expect(plan!.strategy).toEqual([]);
    expect(plan!.checklist).toEqual([]);
    expect(plan!.drafts).toEqual([]);
    expect(plan!.next_steps).toEqual([]);
  });

  it("caps drafts and array lengths", () => {
    const plan = parseApplicationPlan({
      drafts: Array.from({ length: 8 }, (_, i) => ({
        title: `Draft ${i}`,
        draft: "x".repeat(5000),
      })),
      strengths: Array(30).fill("s"),
    });
    expect(plan!.drafts.length).toBeLessThanOrEqual(4);
    expect(plan!.drafts[0].draft.length).toBeLessThanOrEqual(3000);
    expect(plan!.strengths.length).toBeLessThanOrEqual(10);
  });
});
